import type {
  ActiveTab,
  Assignment,
  AssignmentFilter,
  PendingSyncOperation,
  StudyPlanConflictInfo,
  StudyPlanResponse,
  TodoItem,
} from '../types';
import {
  POMODORO_DURATIONS_SEC,
  POMODORO_PHASE_LABELS,
  getNextPomodoroPhase,
  pickDefaultFocusAssignmentId,
  type PomodoroPhase,
  type PomodoroStats,
} from '../utils/pomodoro';
import {
  POMODORO_OP_KEY,
  STUDY_PLAN_OP_KEY,
  assignmentOpKey,
  clearOperationErrors,
  enqueueSyncOperation,
  markOperationConflict,
  markOperationFailed,
  reconcileAssignmentsWithQueue,
  reconcileTodosWithQueue,
  removeOperation,
  resolveStudyPlanConflictInQueue,
  todoOpKey,
} from '../utils/syncQueue';

export interface PomodoroState {
  phase: PomodoroPhase;
  secondsLeft: number;
  isRunning: boolean;
  selectedAssignmentId: string | null;
  stats: PomodoroStats;
  statusNotice: string | null;
}

export interface PlannerState {
  assignments: Assignment[];
  todos: TodoItem[];
  studyPlan: StudyPlanResponse | null;
  studyPlanServerVersion: string | null;
  studyPlanServerExists: boolean | undefined;
  filter: AssignmentFilter;
  searchQuery: string;
  activeTab: ActiveTab;
  isAssignmentModalOpen: boolean;
  editingAssignment: Assignment | null;
  now: Date;
  notificationPermission: NotificationPermission | 'unsupported';
  pomodoro: PomodoroState;
  syncQueue: PendingSyncOperation[];
  isSyncing: boolean;
  subscriptionError: string | null;
}

export const INITIAL_POMODORO_STATS: PomodoroStats = {
  completedSessions: 0,
  totalFocusMinutes: 0,
  lastSessionDate: '',
};

export function createInitialPlannerState(
  initialPermission: NotificationPermission | 'unsupported' = 'unsupported'
): PlannerState {
  return {
    assignments: [],
    todos: [],
    studyPlan: null,
    studyPlanServerVersion: null,
    studyPlanServerExists: undefined,
    filter: 'all',
    searchQuery: '',
    activeTab: 'assignments',
    isAssignmentModalOpen: false,
    editingAssignment: null,
    now: new Date(),
    notificationPermission: initialPermission,
    pomodoro: {
      phase: 'focus',
      secondsLeft: POMODORO_DURATIONS_SEC.focus,
      isRunning: false,
      selectedAssignmentId: null,
      stats: { ...INITIAL_POMODORO_STATS },
      statusNotice: null,
    },
    syncQueue: [],
    isSyncing: false,
    subscriptionError: null,
  };
}

export type PlannerAction =
  | {
      type: 'HYDRATE_USER_DATA';
      assignments: Assignment[];
      todos: TodoItem[];
      studyPlan: StudyPlanResponse | null;
      studyPlanServerVersion?: string | null;
      studyPlanServerExists?: boolean | undefined;
      pomodoroStats: PomodoroStats;
      syncQueue: PendingSyncOperation[];
    }
  | { type: 'RESET_STATE' }
  | { type: 'SET_ACTIVE_TAB'; tab: ActiveTab }
  | { type: 'SET_FILTER'; filter: AssignmentFilter }
  | { type: 'SET_SEARCH_QUERY'; query: string }
  | { type: 'OPEN_ASSIGNMENT_MODAL'; editing: Assignment | null }
  | { type: 'CLOSE_ASSIGNMENT_MODAL' }
  | { type: 'SET_NOW'; now: Date }
  | {
      type: 'SET_NOTIFICATION_PERMISSION';
      permission: NotificationPermission | 'unsupported';
    }
  | {
      type: 'ASSIGNMENT_SAVED';
      assignment: Assignment;
      isNew: boolean;
      queuedAt: string;
    }
  | {
      type: 'ASSIGNMENT_TOGGLED';
      assignmentId: string;
      completed: boolean;
      updatedAt: string;
      queuedAt: string;
    }
  | { type: 'ASSIGNMENT_DELETED'; assignmentId: string; queuedAt: string }
  | {
      type: 'ASSIGNMENTS_SAMPLES_LOADED';
      samples: Assignment[];
      queuedAt: string;
    }
  | { type: 'REMOTE_ASSIGNMENTS_RECEIVED'; assignments: Assignment[] }
  | { type: 'TODO_ADDED'; todo: TodoItem; queuedAt: string }
  | {
      type: 'TODO_TOGGLED';
      todoId: string;
      completed: boolean;
      updatedAt: string;
      queuedAt: string;
    }
  | { type: 'TODO_DELETED'; todoId: string; queuedAt: string }
  | { type: 'TODOS_CLEARED_COMPLETED'; queuedAt: string }
  | { type: 'REMOTE_TODOS_RECEIVED'; todos: TodoItem[] }
  | { type: 'STUDY_PLAN_SAVED'; plan: StudyPlanResponse; queuedAt: string }
  | {
      type: 'REMOTE_STUDY_PLAN_RECEIVED';
      plan: StudyPlanResponse | null;
      serverVersion?: string | null;
      serverExists?: boolean;
      hasPendingWrites?: boolean;
    }
  | {
      type: 'STUDY_PLAN_CONFLICT_RESOLVED';
      resolution: 'keep_local' | 'keep_latest_local' | 'keep_server';
      resolvedAt: string;
    }
  | { type: 'POMODORO_TICK' }
  | { type: 'POMODORO_TOGGLE_RUNNING' }
  | { type: 'POMODORO_SELECT_PHASE'; phase: PomodoroPhase }
  | { type: 'POMODORO_RESET' }
  | { type: 'POMODORO_SKIP_PHASE' }
  | { type: 'POMODORO_SELECT_ASSIGNMENT'; assignmentId: string }
  | { type: 'POMODORO_FOCUS_ASSIGNMENT'; assignmentId: string }
  | {
      type: 'POMODORO_PHASE_COMPLETED';
      sessionDate: string;
      queuedAt: string;
      completedAssignmentTitle?: string | null;
    }
  | { type: 'REMOTE_POMODORO_STATS_RECEIVED'; stats: PomodoroStats | null }
  | { type: 'SYNC_STARTED' }
  | { type: 'SYNC_FINISHED' }
  | { type: 'SYNC_OP_SUCCEEDED'; key: string }
  | { type: 'SYNC_OP_FAILED'; key: string; error: string }
  | { type: 'SYNC_OP_CONFLICT'; key: string; conflict: StudyPlanConflictInfo }
  | { type: 'SYNC_RETRY_REQUESTED' }
  | { type: 'SET_SUBSCRIPTION_ERROR'; error: string | null };

function resolveSelectedAssignmentId(
  assignments: Assignment[],
  currentSelectedId: string | null
): string | null {
  if (currentSelectedId === '__general__') {
    return '__general__';
  }
  const pending = assignments.filter((a) => !a.completed);
  return pickDefaultFocusAssignmentId(pending, currentSelectedId);
}

export function plannerReducer(
  state: PlannerState,
  action: PlannerAction
): PlannerState {
  switch (action.type) {
    case 'HYDRATE_USER_DATA': {
      const reconciledAssignments = reconcileAssignmentsWithQueue(
        action.assignments,
        action.syncQueue
      );
      const reconciledTodos = reconcileTodosWithQueue(
        action.todos,
        action.syncQueue
      );
      return {
        ...state,
        assignments: reconciledAssignments,
        todos: reconciledTodos,
        studyPlan: action.studyPlan,
        studyPlanServerVersion: action.studyPlanServerVersion ?? null,
        studyPlanServerExists: action.studyPlanServerExists,
        syncQueue: action.syncQueue,
        isSyncing: false,
        subscriptionError: null,
        activeTab: 'assignments',
        filter: 'all',
        searchQuery: '',
        isAssignmentModalOpen: false,
        editingAssignment: null,
        pomodoro: {
          phase: 'focus',
          secondsLeft: POMODORO_DURATIONS_SEC.focus,
          isRunning: false,
          selectedAssignmentId: resolveSelectedAssignmentId(
            reconciledAssignments,
            null
          ),
          stats: action.pomodoroStats,
          statusNotice: null,
        },
      };
    }

    case 'RESET_STATE':
      return {
        ...createInitialPlannerState(state.notificationPermission),
        now: state.now,
      };

    case 'SET_ACTIVE_TAB':
      return { ...state, activeTab: action.tab };

    case 'SET_FILTER':
      return { ...state, filter: action.filter };

    case 'SET_SEARCH_QUERY':
      return {
        ...state,
        searchQuery: action.query,
        activeTab:
          action.query && state.activeTab !== 'assignments'
            ? 'assignments'
            : state.activeTab,
      };

    case 'OPEN_ASSIGNMENT_MODAL':
      return {
        ...state,
        isAssignmentModalOpen: true,
        editingAssignment: action.editing,
      };

    case 'CLOSE_ASSIGNMENT_MODAL':
      return {
        ...state,
        isAssignmentModalOpen: false,
        editingAssignment: null,
      };

    case 'SET_NOW':
      return { ...state, now: action.now };

    case 'SET_NOTIFICATION_PERMISSION':
      return { ...state, notificationPermission: action.permission };

    case 'ASSIGNMENT_SAVED': {
      const nextAssignments = action.isNew
        ? [...state.assignments, action.assignment]
        : state.assignments.map((a) =>
            a.id === action.assignment.id ? action.assignment : a
          );
      const nextQueue = enqueueSyncOperation(state.syncQueue, {
        key: assignmentOpKey(action.assignment.id),
        kind: 'assignment_upsert',
        assignment: action.assignment,
        isNew: action.isNew,
        queuedAt: action.queuedAt,
      });
      return {
        ...state,
        assignments: nextAssignments,
        syncQueue: nextQueue,
        pomodoro: {
          ...state.pomodoro,
          selectedAssignmentId: resolveSelectedAssignmentId(
            nextAssignments,
            state.pomodoro.selectedAssignmentId
          ),
        },
      };
    }

    case 'ASSIGNMENT_TOGGLED': {
      const nextAssignments = state.assignments.map((a) =>
        a.id === action.assignmentId
          ? { ...a, completed: action.completed, updatedAt: action.updatedAt }
          : a
      );
      const nextQueue = enqueueSyncOperation(state.syncQueue, {
        key: assignmentOpKey(action.assignmentId),
        kind: 'assignment_toggle',
        assignmentId: action.assignmentId,
        completed: action.completed,
        updatedAt: action.updatedAt,
        queuedAt: action.queuedAt,
      });
      return {
        ...state,
        assignments: nextAssignments,
        syncQueue: nextQueue,
        pomodoro: {
          ...state.pomodoro,
          selectedAssignmentId: resolveSelectedAssignmentId(
            nextAssignments,
            state.pomodoro.selectedAssignmentId
          ),
        },
      };
    }

    case 'ASSIGNMENT_DELETED': {
      const nextAssignments = state.assignments.filter(
        (a) => a.id !== action.assignmentId
      );
      const nextQueue = enqueueSyncOperation(state.syncQueue, {
        key: assignmentOpKey(action.assignmentId),
        kind: 'assignment_delete',
        assignmentId: action.assignmentId,
        queuedAt: action.queuedAt,
      });
      return {
        ...state,
        assignments: nextAssignments,
        syncQueue: nextQueue,
        pomodoro: {
          ...state.pomodoro,
          selectedAssignmentId: resolveSelectedAssignmentId(
            nextAssignments,
            state.pomodoro.selectedAssignmentId
          ),
        },
      };
    }

    case 'ASSIGNMENTS_SAMPLES_LOADED': {
      const nextAssignments = [...state.assignments, ...action.samples];
      let nextQueue = state.syncQueue;
      for (const sample of action.samples) {
        nextQueue = enqueueSyncOperation(nextQueue, {
          key: assignmentOpKey(sample.id),
          kind: 'assignment_upsert',
          assignment: sample,
          isNew: true,
          queuedAt: action.queuedAt,
        });
      }
      return {
        ...state,
        assignments: nextAssignments,
        syncQueue: nextQueue,
        pomodoro: {
          ...state.pomodoro,
          selectedAssignmentId: resolveSelectedAssignmentId(
            nextAssignments,
            state.pomodoro.selectedAssignmentId
          ),
        },
      };
    }

    case 'REMOTE_ASSIGNMENTS_RECEIVED': {
      const reconciled = reconcileAssignmentsWithQueue(
        action.assignments,
        state.syncQueue
      );
      return {
        ...state,
        assignments: reconciled,
        subscriptionError: null,
        pomodoro: {
          ...state.pomodoro,
          selectedAssignmentId: resolveSelectedAssignmentId(
            reconciled,
            state.pomodoro.selectedAssignmentId
          ),
        },
      };
    }

    case 'TODO_ADDED': {
      const nextTodos = [action.todo, ...state.todos];
      const nextQueue = enqueueSyncOperation(state.syncQueue, {
        key: todoOpKey(action.todo.id),
        kind: 'todo_upsert',
        todo: action.todo,
        isNew: true,
        queuedAt: action.queuedAt,
      });
      return {
        ...state,
        todos: nextTodos,
        syncQueue: nextQueue,
      };
    }

    case 'TODO_TOGGLED': {
      const nextTodos = state.todos.map((t) =>
        t.id === action.todoId
          ? { ...t, completed: action.completed, updatedAt: action.updatedAt }
          : t
      );
      const nextQueue = enqueueSyncOperation(state.syncQueue, {
        key: todoOpKey(action.todoId),
        kind: 'todo_toggle',
        todoId: action.todoId,
        completed: action.completed,
        updatedAt: action.updatedAt,
        queuedAt: action.queuedAt,
      });
      return {
        ...state,
        todos: nextTodos,
        syncQueue: nextQueue,
      };
    }

    case 'TODO_DELETED': {
      const nextTodos = state.todos.filter((t) => t.id !== action.todoId);
      const nextQueue = enqueueSyncOperation(state.syncQueue, {
        key: todoOpKey(action.todoId),
        kind: 'todo_delete',
        todoId: action.todoId,
        queuedAt: action.queuedAt,
      });
      return {
        ...state,
        todos: nextTodos,
        syncQueue: nextQueue,
      };
    }

    case 'TODOS_CLEARED_COMPLETED': {
      const removed = state.todos.filter((t) => t.completed);
      if (removed.length === 0) return state;
      const nextTodos = state.todos.filter((t) => !t.completed);
      let nextQueue = state.syncQueue;
      for (const item of removed) {
        nextQueue = enqueueSyncOperation(nextQueue, {
          key: todoOpKey(item.id),
          kind: 'todo_delete',
          todoId: item.id,
          queuedAt: action.queuedAt,
        });
      }
      return {
        ...state,
        todos: nextTodos,
        syncQueue: nextQueue,
      };
    }

    case 'REMOTE_TODOS_RECEIVED': {
      return {
        ...state,
        todos: reconcileTodosWithQueue(action.todos, state.syncQueue),
      };
    }

    case 'STUDY_PLAN_SAVED': {
      const nextQueue = enqueueSyncOperation(state.syncQueue, {
        key: STUDY_PLAN_OP_KEY,
        kind: 'study_plan_save',
        plan: action.plan,
        queuedAt: action.queuedAt,
        baseServerVersion: state.studyPlanServerVersion,
        basePlanExists: state.studyPlanServerExists,
      });
      return {
        ...state,
        studyPlan: action.plan,
        syncQueue: nextQueue,
      };
    }

    case 'REMOTE_STUDY_PLAN_RECEIVED': {
      const isAuthoritative = !action.hasPendingWrites;
      const nextServerVersion =
        isAuthoritative && action.serverVersion !== undefined
          ? action.serverVersion
          : state.studyPlanServerVersion;
      const nextServerExists =
        isAuthoritative && action.serverExists !== undefined
          ? action.serverExists
          : state.studyPlanServerExists;

      const hasPendingPlanSave = state.syncQueue.some(
        (op) => op.key === STUDY_PLAN_OP_KEY
      );
      if (hasPendingPlanSave || !action.plan) {
        return {
          ...state,
          studyPlanServerVersion: nextServerVersion,
          studyPlanServerExists: nextServerExists,
        };
      }
      return {
        ...state,
        studyPlan: action.plan,
        studyPlanServerVersion: nextServerVersion,
        studyPlanServerExists: nextServerExists,
      };
    }

    case 'STUDY_PLAN_CONFLICT_RESOLVED': {
      const result = resolveStudyPlanConflictInQueue(
        state.syncQueue,
        action.resolution,
        action.resolvedAt
      );
      if (!result.resolved) {
        return state;
      }
      return {
        ...state,
        studyPlan:
          action.resolution === 'keep_server'
            ? result.keptPlan
            : result.keptPlan ?? state.studyPlan,
        studyPlanServerVersion:
          result.resolvedServerVersion !== null
            ? result.resolvedServerVersion
            : action.resolution === 'keep_server'
              ? null
              : state.studyPlanServerVersion,
        studyPlanServerExists:
          result.resolvedServerExists !== undefined
            ? result.resolvedServerExists
            : state.studyPlanServerExists,
        syncQueue: result.queue,
      };
    }

    case 'POMODORO_TICK': {
      if (!state.pomodoro.isRunning) return state;
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          secondsLeft: Math.max(0, state.pomodoro.secondsLeft - 1),
        },
      };
    }

    case 'POMODORO_TOGGLE_RUNNING':
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          isRunning: !state.pomodoro.isRunning,
          statusNotice: null,
        },
      };

    case 'POMODORO_SELECT_PHASE':
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          isRunning: false,
          phase: action.phase,
          secondsLeft: POMODORO_DURATIONS_SEC[action.phase],
          statusNotice: null,
        },
      };

    case 'POMODORO_RESET':
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          isRunning: false,
          secondsLeft: POMODORO_DURATIONS_SEC[state.pomodoro.phase],
          statusNotice: null,
        },
      };

    case 'POMODORO_SKIP_PHASE': {
      const nextPhase = getNextPomodoroPhase(
        state.pomodoro.phase,
        state.pomodoro.stats.completedSessions
      );
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          isRunning: false,
          phase: nextPhase,
          secondsLeft: POMODORO_DURATIONS_SEC[nextPhase],
          statusNotice: null,
        },
      };
    }

    case 'POMODORO_SELECT_ASSIGNMENT':
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          selectedAssignmentId: action.assignmentId,
          statusNotice: null,
        },
      };

    case 'POMODORO_FOCUS_ASSIGNMENT':
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          selectedAssignmentId: action.assignmentId,
          phase: 'focus',
          secondsLeft: POMODORO_DURATIONS_SEC.focus,
          isRunning: true,
          statusNotice: null,
        },
      };

    case 'POMODORO_PHASE_COMPLETED': {
      const currentPhase = state.pomodoro.phase;
      const currentStats = state.pomodoro.stats;
      let nextStats = currentStats;
      let nextQueue = state.syncQueue;

      if (currentPhase === 'focus') {
        nextStats = {
          completedSessions: currentStats.completedSessions + 1,
          totalFocusMinutes: currentStats.totalFocusMinutes + 25,
          lastSessionDate: action.sessionDate,
        };
        nextQueue = enqueueSyncOperation(state.syncQueue, {
          key: POMODORO_OP_KEY,
          kind: 'pomodoro_stats_save',
          stats: nextStats,
          queuedAt: action.queuedAt,
        });
      }

      const nextPhase = getNextPomodoroPhase(
        currentPhase,
        currentStats.completedSessions
      );

      const statusNotice =
        currentPhase === 'focus'
          ? action.completedAssignmentTitle
            ? `Focus block done for "${action.completedAssignmentTitle}". Time for a ${POMODORO_PHASE_LABELS[nextPhase].toLowerCase()}.`
            : `Focus block complete. Time for a ${POMODORO_PHASE_LABELS[nextPhase].toLowerCase()}.`
          : 'Break finished. Ready for your next focus block.';

      return {
        ...state,
        syncQueue: nextQueue,
        pomodoro: {
          ...state.pomodoro,
          isRunning: false,
          phase: nextPhase,
          secondsLeft: POMODORO_DURATIONS_SEC[nextPhase],
          stats: nextStats,
          statusNotice,
        },
      };
    }

    case 'REMOTE_POMODORO_STATS_RECEIVED': {
      const hasPendingStats = state.syncQueue.some(
        (op) => op.key === POMODORO_OP_KEY
      );
      if (hasPendingStats || !action.stats) {
        return state;
      }
      // Prefer whichever record reflects higher recorded progress so legacy local sessions aren't lost
      if (
        action.stats.completedSessions < state.pomodoro.stats.completedSessions ||
        action.stats.totalFocusMinutes < state.pomodoro.stats.totalFocusMinutes
      ) {
        return state;
      }
      return {
        ...state,
        pomodoro: {
          ...state.pomodoro,
          stats: action.stats,
        },
      };
    }

    case 'SYNC_STARTED':
      return { ...state, isSyncing: true };

    case 'SYNC_FINISHED':
      return { ...state, isSyncing: false };

    case 'SYNC_OP_SUCCEEDED':
      return {
        ...state,
        syncQueue: removeOperation(state.syncQueue, action.key),
      };

    case 'SYNC_OP_FAILED':
      return {
        ...state,
        syncQueue: markOperationFailed(state.syncQueue, action.key, action.error),
      };

    case 'SYNC_OP_CONFLICT':
      return {
        ...state,
        syncQueue: markOperationConflict(
          state.syncQueue,
          action.key,
          action.conflict
        ),
      };

    case 'SYNC_RETRY_REQUESTED':
      return {
        ...state,
        syncQueue: clearOperationErrors(state.syncQueue),
      };

    case 'SET_SUBSCRIPTION_ERROR':
      return { ...state, subscriptionError: action.error };

    default:
      return state;
  }
}
