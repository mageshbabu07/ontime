import type {
  Assignment,
  PendingSyncOperation,
  SyncStatusState,
  TodoItem,
} from '../types';

export function assignmentOpKey(assignmentId: string): string {
  return `assignment:${assignmentId}`;
}

export function todoOpKey(todoId: string): string {
  return `todo:${todoId}`;
}

export const POMODORO_OP_KEY = 'pomodoro:stats';
export const STUDY_PLAN_OP_KEY = 'study_plan:current';

/**
 * Adds or coalesces an operation into the per-user offline sync queue
 * so redundant edits on the same entity never conflict or duplicate writes.
 */
export function enqueueSyncOperation(
  queue: PendingSyncOperation[],
  nextOp: PendingSyncOperation
): PendingSyncOperation[] {
  const existingIdx = queue.findIndex((op) => op.key === nextOp.key);
  if (existingIdx === -1) {
    return [...queue, nextOp];
  }

  const existing = queue[existingIdx];
  const rest = queue.filter((_, idx) => idx !== existingIdx);

  // Assignment coalescing
  if (existing.kind === 'assignment_upsert' && nextOp.kind === 'assignment_upsert') {
    return [
      ...rest,
      {
        ...nextOp,
        isNew: existing.isNew,
        failedError: undefined,
      },
    ];
  }

  if (existing.kind === 'assignment_upsert' && nextOp.kind === 'assignment_toggle') {
    return [
      ...rest,
      {
        ...existing,
        assignment: {
          ...existing.assignment,
          completed: nextOp.completed,
          updatedAt: nextOp.updatedAt,
        },
        queuedAt: nextOp.queuedAt,
        failedError: undefined,
      },
    ];
  }

  if (existing.kind === 'assignment_upsert' && nextOp.kind === 'assignment_delete') {
    if (existing.isNew) {
      // Created and deleted offline before ever reaching Firestore -> drop cleanly
      return rest;
    }
    return [...rest, { ...nextOp, failedError: undefined }];
  }

  if (existing.kind === 'assignment_delete' && nextOp.kind === 'assignment_upsert') {
    return [...rest, { ...nextOp, isNew: false, failedError: undefined }];
  }

  // To-Do coalescing
  if (existing.kind === 'todo_upsert' && nextOp.kind === 'todo_upsert') {
    return [
      ...rest,
      {
        ...nextOp,
        isNew: existing.isNew,
        failedError: undefined,
      },
    ];
  }

  if (existing.kind === 'todo_upsert' && nextOp.kind === 'todo_toggle') {
    return [
      ...rest,
      {
        ...existing,
        todo: {
          ...existing.todo,
          completed: nextOp.completed,
          updatedAt: nextOp.updatedAt,
        },
        queuedAt: nextOp.queuedAt,
        failedError: undefined,
      },
    ];
  }

  if (existing.kind === 'todo_upsert' && nextOp.kind === 'todo_delete') {
    if (existing.isNew) {
      return rest;
    }
    return [...rest, { ...nextOp, failedError: undefined }];
  }

  if (existing.kind === 'todo_delete' && nextOp.kind === 'todo_upsert') {
    return [...rest, { ...nextOp, isNew: false, failedError: undefined }];
  }

  // Default: replace older op on the same key cleanly
  return [...rest, { ...nextOp, failedError: undefined }];
}

/**
 * Reconciles an incoming Firestore assignments snapshot with unsynced local operations
 * so offline or pending/failed edits are preserved until synced.
 */
export function reconcileAssignmentsWithQueue(
  remoteItems: Assignment[],
  queue: PendingSyncOperation[]
): Assignment[] {
  const byId = new Map<string, Assignment>();
  for (const item of remoteItems) {
    byId.set(item.id, item);
  }

  for (const op of queue) {
    if (op.kind === 'assignment_upsert') {
      byId.set(op.assignment.id, op.assignment);
    } else if (op.kind === 'assignment_toggle') {
      const target = byId.get(op.assignmentId);
      if (target) {
        byId.set(op.assignmentId, {
          ...target,
          completed: op.completed,
          updatedAt: op.updatedAt,
        });
      }
    } else if (op.kind === 'assignment_delete') {
      byId.delete(op.assignmentId);
    }
  }

  return Array.from(byId.values());
}

/**
 * Reconciles an incoming Firestore todos snapshot with unsynced local operations.
 */
export function reconcileTodosWithQueue(
  remoteItems: TodoItem[],
  queue: PendingSyncOperation[]
): TodoItem[] {
  const byId = new Map<string, TodoItem>();
  for (const item of remoteItems) {
    byId.set(item.id, item);
  }

  for (const op of queue) {
    if (op.kind === 'todo_upsert') {
      byId.set(op.todo.id, op.todo);
    } else if (op.kind === 'todo_toggle') {
      const target = byId.get(op.todoId);
      if (target) {
        byId.set(op.todoId, {
          ...target,
          completed: op.completed,
          updatedAt: op.updatedAt,
        });
      }
    } else if (op.kind === 'todo_delete') {
      byId.delete(op.todoId);
    }
  }

  return Array.from(byId.values());
}

export function markOperationFailed(
  queue: PendingSyncOperation[],
  key: string,
  errorMessage: string
): PendingSyncOperation[] {
  return queue.map((op) =>
    op.key === key ? { ...op, failedError: errorMessage } : op
  );
}

export function clearOperationErrors(
  queue: PendingSyncOperation[]
): PendingSyncOperation[] {
  return queue.map((op) =>
    op.failedError ? { ...op, failedError: undefined } : op
  );
}

export function removeOperation(
  queue: PendingSyncOperation[],
  key: string
): PendingSyncOperation[] {
  return queue.filter((op) => op.key !== key);
}

export function getSyncStatusSummary(
  queue: PendingSyncOperation[],
  isSyncing: boolean
): SyncStatusState {
  const failedOps = queue.filter((op) => Boolean(op.failedError));
  return {
    pendingCount: queue.length,
    failedCount: failedOps.length,
    isSyncing,
    lastError: failedOps.length > 0 ? failedOps[0].failedError ?? null : null,
  };
}

/**
 * Distinguishes transient connectivity errors (wait for reconnect) from hard write errors.
 */
export function isRetryableNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  if (
    code === 'permission-denied' ||
    code === 'invalid-argument' ||
    code === 'not-found' ||
    code === 'already-exists' ||
    code === 'study-plan-conflict'
  ) {
    return false;
  }
  if (/unavailable|deadline-exceeded|aborted|resource-exhausted/i.test(code)) {
    return true;
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  if (/permission-denied|invalid-argument|study-plan-conflict/i.test(msg)) {
    return false;
  }
  return /client is offline|unavailable|aborted|deadline-exceeded|network|failed to fetch|timed out|timeout/i.test(
    msg
  );
}
