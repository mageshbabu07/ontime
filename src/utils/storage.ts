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
export function createSampleAssignments(
  userId: string | null | undefined,
  now: Date = new Date()
): Assignment[] {
  const uid = cleanStorageUid(userId);
  if (!uid) return [];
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
      id: `sample_1_${uid.slice(0, 6)}`,
      userId: uid,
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
      id: `sample_2_${uid.slice(0, 6)}`,
      userId: uid,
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
      id: `sample_3_${uid.slice(0, 6)}`,
      userId: uid,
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
      id: `sample_4_${uid.slice(0, 6)}`,
      userId: uid,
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
      id: `sample_5_${uid.slice(0, 6)}`,
      userId: uid,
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

export function cleanStorageUid(userId: unknown): string | null {
  if (typeof userId !== 'string') return null;
  const trimmed = userId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function loadLocalAssignments(userId: string | null | undefined): Assignment[] {
  const uid = cleanStorageUid(userId);
  if (!uid) return [];
  const raw = readJson<Assignment[]>(`${ASSIGNMENTS_PREFIX}${uid}`, []);
  return Array.isArray(raw) ? filterOwnedAssignments(raw, uid) : [];
}

export function saveLocalAssignments(
  userId: string | null | undefined,
  assignments: Assignment[]
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  writeJson(`${ASSIGNMENTS_PREFIX}${uid}`, filterOwnedAssignments(assignments, uid));
}

export function loadLocalTodos(userId: string | null | undefined): TodoItem[] {
  const uid = cleanStorageUid(userId);
  if (!uid) return [];
  const raw = readJson<TodoItem[]>(`${TODOS_PREFIX}${uid}`, []);
  return Array.isArray(raw) ? filterOwnedTodos(raw, uid) : [];
}

export function saveLocalTodos(
  userId: string | null | undefined,
  todos: TodoItem[]
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  writeJson(`${TODOS_PREFIX}${uid}`, filterOwnedTodos(todos, uid));
}

export function loadLocalStudyPlan(
  userId: string | null | undefined
): StudyPlanResponse | null {
  const uid = cleanStorageUid(userId);
  if (!uid) return null;
  return readJson<StudyPlanResponse | null>(`${STUDY_PLAN_PREFIX}${uid}`, null);
}

export function saveLocalStudyPlan(
  userId: string | null | undefined,
  plan: StudyPlanResponse | null
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  if (!plan) {
    try {
      localStorage.removeItem(`${STUDY_PLAN_PREFIX}${uid}`);
    } catch {
      // Ignore storage errors
    }
    return;
  }
  writeJson(`${STUDY_PLAN_PREFIX}${uid}`, plan);
}

export interface StoredStudyPlanMeta {
  serverVersion: string | null;
  serverExists: boolean | undefined;
}

const STUDY_PLAN_META_PREFIX = 'sat_study_plan_meta_v1_';
const STUDY_PLAN_BACKUP_PREFIX = 'sat_study_plan_backup_v1_';

export function loadStudyPlanMeta(
  userId: string | null | undefined
): StoredStudyPlanMeta {
  const defaultMeta: StoredStudyPlanMeta = {
    serverVersion: null,
    serverExists: undefined,
  };
  const uid = cleanStorageUid(userId);
  if (!uid) return defaultMeta;
  return readJson<StoredStudyPlanMeta>(`${STUDY_PLAN_META_PREFIX}${uid}`, defaultMeta);
}

export function saveStudyPlanMeta(
  userId: string | null | undefined,
  meta: StoredStudyPlanMeta
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  writeJson(`${STUDY_PLAN_META_PREFIX}${uid}`, meta);
}

export interface StoredStudyPlanConflictBackup {
  ownerUid?: string;
  savedAt: string;
  resolution: 'keep_local' | 'keep_server';
  keptPlan: StudyPlanResponse | null;
  discardedPlans: StudyPlanResponse[];
}

export function loadStudyPlanConflictBackups(
  userId: string | null | undefined
): StoredStudyPlanConflictBackup[] {
  const uid = cleanStorageUid(userId);
  if (!uid) return [];
  const raw = readJson<StoredStudyPlanConflictBackup[]>(
    `${STUDY_PLAN_BACKUP_PREFIX}${uid}`,
    []
  );
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry) => !entry.ownerUid || entry.ownerUid === uid);
}

export function appendStudyPlanConflictBackup(
  userId: string | null | undefined,
  entry: StoredStudyPlanConflictBackup
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  if (entry.ownerUid && entry.ownerUid !== uid) return;
  const existing = readJson<StoredStudyPlanConflictBackup[]>(
    `${STUDY_PLAN_BACKUP_PREFIX}${uid}`,
    []
  );
  const safeExisting = Array.isArray(existing) ? existing : [];
  const stamped: StoredStudyPlanConflictBackup = { ...entry, ownerUid: uid };
  const next = [stamped, ...safeExisting].slice(0, 10);
  writeJson(`${STUDY_PLAN_BACKUP_PREFIX}${uid}`, next);
}

export function loadSyncQueue(
  userId: string | null | undefined
): PendingSyncOperation[] {
  const uid = cleanStorageUid(userId);
  if (!uid) return [];
  return readJson<PendingSyncOperation[]>(`${SYNC_QUEUE_PREFIX}${uid}`, []);
}

export function saveSyncQueue(
  userId: string | null | undefined,
  queue: PendingSyncOperation[]
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  writeJson(`${SYNC_QUEUE_PREFIX}${uid}`, queue);
}

export function getNotifiedMap(
  userId: string | null | undefined
): Record<string, string> {
  const uid = cleanStorageUid(userId);
  if (!uid) return {};
  return readJson<Record<string, string>>(`${NOTIFIED_PREFIX}${uid}`, {});
}

export function markAssignmentNotified(
  userId: string | null | undefined,
  assignmentId: string
): void {
  const uid = cleanStorageUid(userId);
  if (!uid || typeof assignmentId !== 'string' || !assignmentId.trim()) return;
  const map = getNotifiedMap(uid);
  map[assignmentId.trim()] = new Date().toISOString();
  writeJson(`${NOTIFIED_PREFIX}${uid}`, map);
}

export interface StoredPomodoroStats {
  completedSessions: number;
  totalFocusMinutes: number;
  lastSessionDate: string;
}

export function loadPomodoroStats(
  userId: string | null | undefined
): StoredPomodoroStats {
  const defaultStats: StoredPomodoroStats = {
    completedSessions: 0,
    totalFocusMinutes: 0,
    lastSessionDate: '',
  };
  const uid = cleanStorageUid(userId);
  if (!uid) return defaultStats;
  return readJson<StoredPomodoroStats>(`${POMODORO_PREFIX}${uid}`, defaultStats);
}

export function savePomodoroStats(
  userId: string | null | undefined,
  stats: StoredPomodoroStats
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  writeJson(`${POMODORO_PREFIX}${uid}`, stats);
}

export function loadChatHistory(userId: string | null | undefined): ChatMessage[] {
  const uid = cleanStorageUid(userId);
  if (!uid) return [];
  const raw = readJson<ChatMessage[]>(`${CHAT_PREFIX}${uid}`, []);
  return Array.isArray(raw) ? raw : [];
}

export function saveChatHistory(
  userId: string | null | undefined,
  messages: ChatMessage[]
): void {
  const uid = cleanStorageUid(userId);
  if (!uid) return;
  writeJson(`${CHAT_PREFIX}${uid}`, messages);
}


