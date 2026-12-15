import type { Assignment, LocalUserRecord, StudentUser } from '../types';

const USERS_KEY = 'sat_users_v1';
const SESSION_KEY = 'sat_session_v1';
const ASSIGNMENTS_PREFIX = 'sat_assignments_v1_';
const NOTIFIED_PREFIX = 'sat_notified_v1_';

export const DEMO_STUDENT_USERNAME = 'alex';
export const DEMO_STUDENT_EMAIL = 'alex@campus.edu';
export const DEMO_STUDENT_PHONE = '+1 555 010 2026';
export const DEMO_STUDENT_PASS = 'study123';

/**
 * Simple deterministic hash for offline localStorage password storage.
 */
export function hashPassword(password: string): string {
  let hash = 2166136261;
  for (let i = 0; i < password.length; i++) {
    hash ^= password.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h_${(hash >>> 0).toString(16)}`;
}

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
 * so students or evaluators can explore all status states right away.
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

export function ensureDemoStudentSeeded(): LocalUserRecord[] {
  const users = readJson<LocalUserRecord[]>(USERS_KEY, []);
  const demoIndex = users.findIndex(
    (u) => u.email.toLowerCase() === DEMO_STUDENT_EMAIL
  );
  if (demoIndex === -1) {
    const demoUser: LocalUserRecord = {
      uid: 'demo_student_alex',
      name: 'Alex Rivera',
      username: DEMO_STUDENT_USERNAME,
      email: DEMO_STUDENT_EMAIL,
      phone: DEMO_STUDENT_PHONE,
      verified: true,
      passwordHash: hashPassword(DEMO_STUDENT_PASS),
      createdAt: new Date().toISOString(),
    };
    const nextUsers = [demoUser, ...users];
    writeJson(USERS_KEY, nextUsers);
    const existingTasks = readJson<Assignment[]>(
      `${ASSIGNMENTS_PREFIX}${demoUser.uid}`,
      []
    );
    if (existingTasks.length === 0) {
      writeJson(
        `${ASSIGNMENTS_PREFIX}${demoUser.uid}`,
        createSampleAssignments(demoUser.uid)
      );
    }
    return nextUsers;
  }

  // Ensure older seeded demo user has username & phone populated
  if (!users[demoIndex].username) {
    const updated = users.map((u, idx) =>
      idx === demoIndex
        ? {
            ...u,
            username: DEMO_STUDENT_USERNAME,
            phone: u.phone ?? DEMO_STUDENT_PHONE,
            verified: true,
          }
        : u
    );
    writeJson(USERS_KEY, updated);
    return updated;
  }

  return users;
}

export function checkRegistrationAvailability(input: {
  username: string;
  email: string;
}): string | null {
  const users = ensureDemoStudentSeeded();
  const normalizedUsername = input.username.trim().toLowerCase();
  const normalizedEmail = input.email.trim().toLowerCase();

  if (
    users.some(
      (u) =>
        u.username?.toLowerCase() === normalizedUsername ||
        u.email.toLowerCase() === normalizedUsername
    )
  ) {
    return 'This username is already taken. Try another or log in.';
  }

  if (users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
    return 'An account with this Google email already exists. Try logging in.';
  }

  return null;
}

export function signUpLocalStudent(input: {
  username: string;
  phone: string;
  email: string;
  password: string;
  verified?: boolean;
  skipSessionSave?: boolean;
  uidOverride?: string;
  authProvider?: 'local' | 'google';
}): { user?: StudentUser; error?: string } {
  const users = ensureDemoStudentSeeded();
  const cleanUsername = input.username.trim();
  const normalizedEmail = input.email.trim().toLowerCase();

  const duplicateError = checkRegistrationAvailability({
    username: cleanUsername,
    email: normalizedEmail,
  });
  if (duplicateError) {
    return { error: duplicateError };
  }

  const uid =
    input.uidOverride ||
    `local_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const newRecord: LocalUserRecord = {
    uid,
    name: cleanUsername,
    username: cleanUsername,
    email: normalizedEmail,
    phone: input.phone.trim(),
    verified: input.verified ?? true,
    passwordHash: hashPassword(input.password),
    createdAt: new Date().toISOString(),
  };

  writeJson(USERS_KEY, [...users, newRecord]);

  const sessionUser: StudentUser = {
    uid: newRecord.uid,
    name: newRecord.name,
    username: newRecord.username,
    email: newRecord.email,
    phone: newRecord.phone,
    verified: newRecord.verified,
    authProvider: input.authProvider ?? 'local',
  };
  if (!input.skipSessionSave) {
    saveSession(sessionUser);
  }
  return { user: sessionUser };
}

export function markLocalStudentVerified(
  identifier: string,
  verifiedEmail?: string
): StudentUser | null {
  const users = ensureDemoStudentSeeded();
  const normalized = identifier.trim().toLowerCase();
  const idx = users.findIndex(
    (u) =>
      u.uid === identifier ||
      u.username?.toLowerCase() === normalized ||
      u.email.toLowerCase() === normalized
  );
  if (idx === -1) return null;

  const target = users[idx];
  const updatedRecord: LocalUserRecord = {
    ...target,
    email: verifiedEmail ? verifiedEmail.trim().toLowerCase() : target.email,
    verified: true,
  };
  const nextUsers = users.map((u, i) => (i === idx ? updatedRecord : u));
  writeJson(USERS_KEY, nextUsers);

  const sessionUser: StudentUser = {
    uid: updatedRecord.uid,
    name: updatedRecord.name,
    username: updatedRecord.username ?? updatedRecord.email.split('@')[0],
    email: updatedRecord.email,
    phone: updatedRecord.phone,
    verified: true,
    authProvider: 'local',
  };
  saveSession(sessionUser);
  return sessionUser;
}

export function loginLocalStudent(input: {
  username: string;
  password: string;
}): {
  user?: StudentUser;
  pendingVerificationUser?: StudentUser;
  error?: string;
} {
  const users = ensureDemoStudentSeeded();
  const normalizedIdentifier = input.username.trim().toLowerCase();
  const match = users.find(
    (u) =>
      u.username?.toLowerCase() === normalizedIdentifier ||
      u.email.toLowerCase() === normalizedIdentifier
  );

  if (!match || match.passwordHash !== hashPassword(input.password)) {
    return { error: 'Invalid username or password.' };
  }

  const studentUser: StudentUser = {
    uid: match.uid,
    name: match.name,
    username: match.username ?? match.email.split('@')[0],
    email: match.email,
    phone: match.phone,
    verified: match.verified ?? true,
    authProvider: 'local',
  };

  if (match.verified === false) {
    return { pendingVerificationUser: studentUser };
  }

  saveSession(studentUser);
  return { user: studentUser };
}

export function getSavedSession(): StudentUser | null {
  return readJson<StudentUser | null>(SESSION_KEY, null);
}

export function saveSession(user: StudentUser | null): void {
  if (!user) {
    localStorage.removeItem(SESSION_KEY);
    return;
  }
  writeJson(SESSION_KEY, user);
}

export function loadLocalAssignments(userId: string): Assignment[] {
  return readJson<Assignment[]>(`${ASSIGNMENTS_PREFIX}${userId}`, []);
}

export function saveLocalAssignments(userId: string, assignments: Assignment[]): void {
  writeJson(`${ASSIGNMENTS_PREFIX}${userId}`, assignments);
}

const POMODORO_PREFIX = 'sat_pomodoro_v1_';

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
  writeJson(`${POMODORO_PREFIX}${userId}`, stats);
}
