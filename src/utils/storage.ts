import type {
  Assignment,
  ChatMessage,
  PendingSyncOperation,
  StudyPlanResponse,
  TodoItem,
} from '../types';
import {
  filterOwnedAssignments,
  filterOwnedTodos,
} from './sessionIsolation';

const ASSIGNMENTS_PREFIX = 'sat_assignments_v1_';
const TODOS_PREFIX = 'sat_todos_v1_';
const STUDY_PLAN_PREFIX = 'sat_study_plan_v1_';
const SYNC_QUEUE_PREFIX = 'sat_sync_queue_v1_';
const NOTIFIED_PREFIX = 'sat_notified_v1_';
const POMODORO_PREFIX = 'sat_pomodoro_v1_';
const CHAT_PREFIX = 'sat_chat_v1_';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

/**
 * Generates realistic sample assignments relative to the current date
 * so students can explore all status states right away.
 */
export function createSampleAssignments(userId: string, now: Date = new Date()): Assignment[] {
  const formatLocal = (offsetHours: number) => {
    const d = new Date(now.getTime() + offsetHours * 60 * 60 * 1000);
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
  };

  const created = now.toISOString();

  return [
    {
      id: `sample_1_${userId.slice(0, 6)}`,
      userId,
      subject: 'Calculus II',
      title: 'Integration by Parts Problem Set',
      description: 'Finish problems 4–18 in Section 7.1 and upload scanned work.',
      dueDate: formatLocal(14), // Due within 24h -> yellow + reminder
      priority: 'high',
      completed: false,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: `sample_2_${userId.slice(0, 6)}`,
      userId,
      subject: 'Organic Chemistry',
      title: 'Lab 4 Pre-Lab Safety & Mechanism Notes',
      description: 'Draw reaction mechanism and list reagent boiling points.',
      dueDate: formatLocal(40), // Within 48h -> yellow
      priority: 'medium',
      completed: false,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: `sample_3_${userId.slice(0, 6)}`,
      userId,
      subject: 'World History',
      title: 'Primary Source Response Paper',
      description: '750-word analysis comparing two 19th-century letters.',
      dueDate: formatLocal(96), // 4 days out -> green
      priority: 'medium',
      completed: false,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: `sample_4_${userId.slice(0, 6)}`,
      userId,
      subject: 'Computer Science',
      title: 'Binary Search Tree Unit Tests',
      description: 'Achieve 100% branch coverage on insert and delete.',
      dueDate: formatLocal(-6), // Past due -> red
      priority: 'high',
      completed: false,
      createdAt: created,
      updatedAt: created,
    },
    {
      id: `sample_5_${userId.slice(0, 6)}`,
      userId,
      subject: 'Academic Writing',
      title: 'Annotated Bibliography Draft',
      description: 'Five peer-reviewed sources formatted in APA 7th.',
      dueDate: formatLocal(-24),
      priority: 'low',
      completed: true, // Completed -> grey
      createdAt: created,
      updatedAt: created,
    },
  ];
}

export function loadLocalAssignments(userId: string): Assignment[] {
  if (!userId) return [];
  const raw = readJson<Assignment[]>(`${ASSIGNMENTS_PREFIX}${userId}`, []);
  return Array.isArray(raw) ? filterOwnedAssignments(raw, userId) : [];
}

export function saveLocalAssignments(userId: string, assignments: Assignment[]): void {
  if (!userId) return;
  writeJson(`${ASSIGNMENTS_PREFIX}${userId}`, filterOwnedAssignments(assignments, userId));
}

export function loadLocalTodos(userId: string): TodoItem[] {
  if (!userId) return [];
  const raw = readJson<TodoItem[]>(`${TODOS_PREFIX}${userId}`, []);
  return Array.isArray(raw) ? filterOwnedTodos(raw, userId) : [];
}

export function saveLocalTodos(userId: string, todos: TodoItem[]): void {
  if (!userId) return;
  writeJson(`${TODOS_PREFIX}${userId}`, filterOwnedTodos(todos, userId));
}

export function loadLocalStudyPlan(userId: string): StudyPlanResponse | null {
  return readJson<StudyPlanResponse | null>(`${STUDY_PLAN_PREFIX}${userId}`, null);
}

export function saveLocalStudyPlan(
  userId: string,
  plan: StudyPlanResponse | null
): void {
  if (!plan) {
    try {
      localStorage.removeItem(`${STUDY_PLAN_PREFIX}${userId}`);
    } catch {
      // Ignore storage errors
    }
    return;
  }
  writeJson(`${STUDY_PLAN_PREFIX}${userId}`, plan);
}

export interface StoredStudyPlanMeta {
  serverVersion: string | null;
  serverExists: boolean | undefined;
}

const STUDY_PLAN_META_PREFIX = 'sat_study_plan_meta_v1_';
const STUDY_PLAN_BACKUP_PREFIX = 'sat_study_plan_backup_v1_';

export function loadStudyPlanMeta(userId: string): StoredStudyPlanMeta {
  return readJson<StoredStudyPlanMeta>(`${STUDY_PLAN_META_PREFIX}${userId}`, {
    serverVersion: null,
    serverExists: undefined,
  });
}

export function saveStudyPlanMeta(
  userId: string,
  meta: StoredStudyPlanMeta
): void {
  writeJson(`${STUDY_PLAN_META_PREFIX}${userId}`, meta);
}

export interface StoredStudyPlanConflictBackup {
  ownerUid?: string;
  savedAt: string;
  resolution: 'keep_local' | 'keep_server';
  keptPlan: StudyPlanResponse | null;
  discardedPlans: StudyPlanResponse[];
}

export function loadStudyPlanConflictBackups(
  userId: string
): StoredStudyPlanConflictBackup[] {
  if (!userId) return [];
  const raw = readJson<StoredStudyPlanConflictBackup[]>(
    `${STUDY_PLAN_BACKUP_PREFIX}${userId}`,
    []
  );
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry) => !entry.ownerUid || entry.ownerUid === userId);
}

export function appendStudyPlanConflictBackup(
  userId: string,
  entry: StoredStudyPlanConflictBackup
): void {
  if (!userId) return;
  if (entry.ownerUid && entry.ownerUid !== userId) return;
  const existing = readJson<StoredStudyPlanConflictBackup[]>(
    `${STUDY_PLAN_BACKUP_PREFIX}${userId}`,
    []
  );
  const safeExisting = Array.isArray(existing) ? existing : [];
  const stamped: StoredStudyPlanConflictBackup = { ...entry, ownerUid: userId };
  const next = [stamped, ...safeExisting].slice(0, 10);
  writeJson(`${STUDY_PLAN_BACKUP_PREFIX}${userId}`, next);
}

export function loadSyncQueue(userId: string): PendingSyncOperation[] {
  return readJson<PendingSyncOperation[]>(`${SYNC_QUEUE_PREFIX}${userId}`, []);
}

export function saveSyncQueue(
  userId: string,
  queue: PendingSyncOperation[]
): void {
  writeJson(`${SYNC_QUEUE_PREFIX}${userId}`, queue);
}

export function getNotifiedMap(userId: string): Record<string, string> {
  return readJson<Record<string, string>>(`${NOTIFIED_PREFIX}${userId}`, {});
}

export function markAssignmentNotified(userId: string, assignmentId: string): void {
  const map = getNotifiedMap(userId);
  map[assignmentId] = new Date().toISOString();
  writeJson(`${NOTIFIED_PREFIX}${userId}`, map);
}

export interface StoredPomodoroStats {
  completedSessions: number;
  totalFocusMinutes: number;
  lastSessionDate: string;
}

export function loadPomodoroStats(userId: string): StoredPomodoroStats {
  return readJson<StoredPomodoroStats>(`${POMODORO_PREFIX}${userId}`, {
    completedSessions: 0,
    totalFocusMinutes: 0,
    lastSessionDate: '',
  });
}

export function savePomodoroStats(
  userId: string,
  stats: StoredPomodoroStats
): void {
  if (!userId) return;
  writeJson(`${POMODORO_PREFIX}${userId}`, stats);
}

export function loadChatHistory(userId: string | null | undefined): ChatMessage[] {
  if (!userId) return [];
  const raw = readJson<ChatMessage[]>(`${CHAT_PREFIX}${userId}`, []);
  return Array.isArray(raw) ? raw : [];
}

export function saveChatHistory(
  userId: string | null | undefined,
  messages: ChatMessage[]
): void {
  if (!userId) return;
  writeJson(`${CHAT_PREFIX}${userId}`, messages);
}

