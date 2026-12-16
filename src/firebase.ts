import { initializeApp } from 'firebase/app';
import {
  applyActionCode,
  checkActionCode,
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getFirestore,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type {
  Assignment,
  Priority,
  StudentUser,
  StudyPlanResponse,
  TodoItem,
} from './types';
import { TODO_TEXT_MAX_LENGTH } from './utils/todos';
import {
  DESCRIPTION_MAX_LENGTH,
  DUE_DATE_MAX_LENGTH,
  isValidFirestoreId,
  isValidIsoDueDate,
  NAME_MAX_LENGTH,
  SUBJECT_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from './utils/assignments';
import {
  AUTH_EMAIL_MAX_LENGTH,
  buildVerificationActionCodeSettings,
  formatActionCodeError,
  toStudentUser,
} from './utils/auth';
import {
  STUDY_PLAN_MAX_DAYS,
  STUDY_PLAN_MAX_TASKS_PER_DAY,
  StudyPlanConflictError,
  evaluateStudyPlanWrite,
  extractServerVersion,
  isStudyPlanConflictError,
} from './utils/studyPlanConcurrency';

export {
  STUDY_PLAN_MAX_DAYS,
  STUDY_PLAN_MAX_TASKS_PER_DAY,
  StudyPlanConflictError,
  isStudyPlanConflictError,
};

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  const err = new Error(JSON.stringify(errInfo));
  if (code) {
    (err as { code?: string }).code = code;
  }
  throw err;
}

async function testConnection() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

const ensuredProfileUids = new Set<string>();
const inFlightProfileEnsure = new Map<string, Promise<void>>();

export function buildStudentUser(fbUser: User): StudentUser {
  return toStudentUser(fbUser);
}

function assertVerifiedCurrentUser(userId: string): User {
  const current = auth.currentUser;
  if (!current || current.uid !== userId) {
    throw new Error('Authentication mismatch: active user does not own this record.');
  }
  if (!current.emailVerified) {
    throw new Error('Email verification is required before syncing cloud data.');
  }
  if (!isValidFirestoreId(userId)) {
    throw new Error('Invalid student identifier.');
  }
  return current;
}

function getFirebaseErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String((error as { code?: unknown }).code || '');
  }
  return '';
}

/**
 * Sends Firebase email verification configured with ONTIME ActionCodeSettings.
 * Falls back to default verification email only if the current preview domain is
 * not yet allowlisted in Firebase Console Authorized Domains.
 */
async function sendVerificationWithActionSettings(user: User): Promise<void> {
  const actionCodeSettings = buildVerificationActionCodeSettings();
  try {
    await sendEmailVerification(user, actionCodeSettings);
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';
    if (
      code === 'auth/unauthorized-continue-uri' ||
      code === 'auth/invalid-continue-uri' ||
      code === 'auth/missing-continue-uri'
    ) {
      await sendEmailVerification(user);
      return;
    }
    throw error;
  }
}

/**
 * Creates a Firebase email/password account, stores displayName, and dispatches
 * a real Firebase email verification link. Does NOT write /users/{uid} until verified.
 */
export async function registerWithEmail(input: {
  name: string;
  email: string;
  password: string;
}): Promise<StudentUser> {
  const cleanName = input.name.trim().slice(0, NAME_MAX_LENGTH);
  const cleanEmail = input.email.trim();
  const credential = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);

  if (cleanName) {
    await updateProfile(credential.user, { displayName: cleanName });
    await reload(credential.user);
  }

  await sendVerificationWithActionSettings(credential.user);
  return buildStudentUser(credential.user);
}

/**
 * Signs in with Firebase email/password. Ensures Firestore profile only when
 * emailVerified is already true; otherwise returns an unverified StudentUser.
 */
export async function signInWithEmail(input: {
  email: string;
  password: string;
}): Promise<{ student: StudentUser; emailVerified: boolean }> {
  const credential = await signInWithEmailAndPassword(
    auth,
    input.email.trim(),
    input.password
  );
  await reload(credential.user);

  if (credential.user.emailVerified) {
    await credential.user.getIdToken(true);
    const student = buildStudentUser(credential.user);
    await ensureUserProfileDoc(student);
    return { student, emailVerified: true };
  }

  return {
    student: buildStudentUser(credential.user),
    emailVerified: false,
  };
}

/**
 * Re-sends a Firebase verification email with ActionCodeSettings to the current user.
 */
export async function resendVerificationEmail(): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('No active unverified session. Please sign in first.');
  }
  await sendVerificationWithActionSettings(auth.currentUser);
}

/**
 * Refreshes the Firebase Auth user and ID token, then creates /users/{uid} if verified.
 */
export async function checkEmailVerificationStatus(): Promise<{
  verified: boolean;
  student: StudentUser | null;
}> {
  const current = auth.currentUser;
  if (!current) {
    return { verified: false, student: null };
  }

  await reload(current);
  if (!current.emailVerified) {
    return { verified: false, student: buildStudentUser(current) };
  }

  // Force token refresh so Firestore security rules observe email_verified == true
  await current.getIdToken(true);
  const verifiedStudent = buildStudentUser(current);
  await ensureUserProfileDoc(verifiedStudent);
  return { verified: true, student: verifiedStudent };
}

export interface EmailActionVerificationResult {
  status: 'verified' | 'already-verified' | 'expired' | 'invalid' | 'error';
  email: string | null;
  message: string;
  student: StudentUser | null;
}

/**
 * Processes a Firebase verification link `oobCode` via checkActionCode + applyActionCode.
 * Never marks an account verified unless Firebase confirms it.
 */
export async function processEmailVerificationCode(
  oobCode: string
): Promise<EmailActionVerificationResult> {
  const cleanCode = oobCode.trim();
  if (!cleanCode) {
    return {
      status: 'invalid',
      email: auth.currentUser?.email ?? null,
      message: 'Missing verification code. Please use the link from your email.',
      student: null,
    };
  }

  let targetEmail: string | null = auth.currentUser?.email ?? null;

  try {
    const info = await checkActionCode(auth, cleanCode);
    if (info.data.email) {
      targetEmail = info.data.email;
    }

    await applyActionCode(auth, cleanCode);

    if (auth.currentUser) {
      await reload(auth.currentUser);
      if (auth.currentUser.emailVerified) {
        await auth.currentUser.getIdToken(true);
        const student = buildStudentUser(auth.currentUser);
        await ensureUserProfileDoc(student).catch(() => {
          // Offline or transient sync tolerance; App.tsx also ensures on auth state
        });
        return {
          status: 'verified',
          email: student.email || targetEmail,
          message: 'Your ONTIME account is ready.',
          student,
        };
      }
    }

    return {
      status: 'verified',
      email: targetEmail,
      message: 'Your ONTIME account is ready.',
      student: null,
    };
  } catch (error) {
    const classified = formatActionCodeError(error);

    if (auth.currentUser) {
      try {
        await reload(auth.currentUser);
        if (auth.currentUser.emailVerified && classified.kind === 'invalid') {
          await auth.currentUser.getIdToken(true);
          const student = buildStudentUser(auth.currentUser);
          await ensureUserProfileDoc(student).catch(() => {});
          return {
            status: 'already-verified',
            email: student.email || targetEmail,
            message: 'Your email is already verified. Your ONTIME account is ready.',
            student,
          };
        }
      } catch {
        // Fall through to standard error result
      }
    }

    return {
      status: classified.kind === 'expired' ? 'expired' : classified.kind === 'invalid' ? 'invalid' : 'error',
      email: targetEmail,
      message: classified.message,
      student: null,
    };
  }
}

/**
 * Sends a Firebase password reset email.
 */
export async function sendPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function signInWithGoogle(): Promise<StudentUser> {
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  await user.getIdToken(true);
  const student = buildStudentUser(user);
  if (user.emailVerified) {
    await ensureUserProfileDoc(student);
  }
  return student;
}

export async function signOutFirebase(): Promise<void> {
  ensuredProfileUids.clear();
  inFlightProfileEnsure.clear();
  if (auth.currentUser) {
    await signOut(auth);
  }
}

/**
 * Performs an authenticated fetch against protected ONTIME backend routes using
 * the active Firebase user's ID token (`Authorization: Bearer <token>`).
 * Refreshes the token once and retries if the server responds with HTTP 401.
 */
export async function fetchWithFirebaseAuth(
  url: string,
  init: RequestInit = {}
): Promise<Response> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in to use AI study features.');
  }

  const sendWithToken = async (forceRefresh: boolean): Promise<Response> => {
    const idToken = await currentUser.getIdToken(forceRefresh);
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${idToken}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...init, headers });
  };

  const firstResponse = await sendWithToken(false);
  if (firstResponse.status === 401) {
    return sendWithToken(true);
  }
  return firstResponse;
}

export async function ensureUserProfileDoc(user: StudentUser): Promise<void> {
  if (!auth.currentUser || auth.currentUser.uid !== user.uid) {
    return;
  }
  // Security rules enforce email_verified == true; never write /users/{uid} before verification
  if (!auth.currentUser.emailVerified) {
    return;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }
  if (ensuredProfileUids.has(user.uid)) {
    return;
  }

  const existingPromise = inFlightProfileEnsure.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }

  const path = `users/${user.uid}`;
  const run = (async () => {
    try {
      await auth.currentUser?.getIdToken();
      const userRef = doc(db, 'users', user.uid);
      const existingSnap = await getDocFromServer(userRef);
      const cleanName = user.name.trim().slice(0, NAME_MAX_LENGTH) || 'Student';
      const cleanEmail = (auth.currentUser?.email || user.email || '')
        .trim()
        .slice(0, AUTH_EMAIL_MAX_LENGTH);

      if (existingSnap.exists()) {
        await updateDoc(userRef, {
          name: cleanName,
          email: cleanEmail,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(userRef, {
          uid: user.uid,
          name: cleanName,
          email: cleanEmail,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      ensuredProfileUids.add(user.uid);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, path);
    } finally {
      inFlightProfileEnsure.delete(user.uid);
    }
  })();

  inFlightProfileEnsure.set(user.uid, run);
  return run;
}

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') {
    return val;
  }
  return new Date().toISOString();
}

export function subscribeUserAssignments(
  userId: string,
  onData: (assignments: Assignment[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/assignments`;
  try {
    assertVerifiedCurrentUser(userId);
  } catch (err) {
    onError(err instanceof Error ? err : new Error(String(err)));
    return () => {};
  }

  const q = query(
    collection(db, path),
    where('userId', '==', userId),
    limit(100)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: Assignment[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id ?? d.id),
          userId: String(data.userId ?? userId),
          subject: String(data.subject ?? ''),
          title: String(data.title ?? ''),
          description: String(data.description ?? ''),
          dueDate: String(data.dueDate ?? ''),
          priority: (['low', 'medium', 'high'].includes(String(data.priority))
            ? data.priority
            : 'medium') as Priority,
          completed: Boolean(data.completed),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveAssignmentToFirestore(
  assignment: Assignment,
  isNew: boolean
): Promise<void> {
  const path = `users/${assignment.userId}/assignments/${assignment.id}`;
  const docRef = doc(db, `users/${assignment.userId}/assignments`, assignment.id);

  // Enforce blueprint volumetric and enum constraints prior to write
  const allowedPriority: Priority = ['low', 'medium', 'high'].includes(
    assignment.priority
  )
    ? assignment.priority
    : 'medium';
  const sanitized = {
    subject: assignment.subject.trim().slice(0, SUBJECT_MAX_LENGTH),
    title: assignment.title.trim().slice(0, TITLE_MAX_LENGTH),
    description: assignment.description.trim().slice(0, DESCRIPTION_MAX_LENGTH),
    dueDate: assignment.dueDate.trim().slice(0, DUE_DATE_MAX_LENGTH),
    priority: allowedPriority,
    completed: Boolean(assignment.completed),
  };

  try {
    const currentUser = assertVerifiedCurrentUser(assignment.userId);
    if (!isValidFirestoreId(assignment.id)) {
      throw new Error('Invalid assignment identifier.');
    }
    if (!sanitized.subject) {
      throw new Error('Assignment subject cannot be empty.');
    }
    if (!sanitized.title) {
      throw new Error('Assignment title cannot be empty.');
    }
    if (!isValidIsoDueDate(sanitized.dueDate)) {
      throw new Error('Assignment due date must use YYYY-MM-DD or ISO date-time format.');
    }

    if (isNew) {
      await ensureUserProfileDoc(buildStudentUser(currentUser));
      try {
        await setDoc(docRef, {
          id: assignment.id,
          userId: assignment.userId,
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (createErr) {
        const code = getFirebaseErrorCode(createErr);
        if (code === 'already-exists' || code === 'permission-denied') {
          const serverSnap = await getDocFromServer(docRef);
          if (serverSnap.exists()) {
            await updateDoc(docRef, {
              ...sanitized,
              updatedAt: serverTimestamp(),
            });
            return;
          }
        }
        throw createErr;
      }
    } else {
      try {
        await updateDoc(docRef, {
          ...sanitized,
          updatedAt: serverTimestamp(),
        });
      } catch (updateErr) {
        if (getFirebaseErrorCode(updateErr) === 'not-found') {
          const serverSnap = await getDocFromServer(docRef);
          if (!serverSnap.exists()) {
            await ensureUserProfileDoc(buildStudentUser(currentUser));
            await setDoc(docRef, {
              id: assignment.id,
              userId: assignment.userId,
              ...sanitized,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return;
          }
        }
        throw updateErr;
      }
    }
  } catch (error) {
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      path
    );
  }
}

export async function toggleAssignmentInFirestore(
  userId: string,
  assignmentId: string,
  completed: boolean
): Promise<void> {
  const path = `users/${userId}/assignments/${assignmentId}`;
  const docRef = doc(db, `users/${userId}/assignments`, assignmentId);
  try {
    assertVerifiedCurrentUser(userId);
    if (!isValidFirestoreId(assignmentId)) {
      throw new Error('Invalid assignment identifier.');
    }
    await updateDoc(docRef, {
      completed: Boolean(completed),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAssignmentFromFirestore(
  userId: string,
  assignmentId: string
): Promise<void> {
  const path = `users/${userId}/assignments/${assignmentId}`;
  const docRef = doc(db, `users/${userId}/assignments`, assignmentId);
  try {
    assertVerifiedCurrentUser(userId);
    if (!isValidFirestoreId(assignmentId)) {
      throw new Error('Invalid assignment identifier.');
    }
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/* -------------------------------------------------------------------------- */
/*  Lightweight Personal To-Do Checklist (independent of Assignments)         */
/* -------------------------------------------------------------------------- */

export function subscribeUserTodos(
  userId: string,
  onData: (todos: TodoItem[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/todos`;
  try {
    assertVerifiedCurrentUser(userId);
  } catch (err) {
    onError(err instanceof Error ? err : new Error(String(err)));
    return () => {};
  }

  const q = query(
    collection(db, path),
    where('userId', '==', userId),
    limit(200)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: TodoItem[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id ?? d.id),
          userId: String(data.userId ?? userId),
          text: String(data.text ?? ''),
          completed: Boolean(data.completed),
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveTodoToFirestore(
  todo: TodoItem,
  isNew: boolean
): Promise<void> {
  const path = `users/${todo.userId}/todos/${todo.id}`;
  const docRef = doc(db, `users/${todo.userId}/todos`, todo.id);
  const cleanText = todo.text.trim().slice(0, TODO_TEXT_MAX_LENGTH);

  try {
    const currentUser = assertVerifiedCurrentUser(todo.userId);
    if (!isValidFirestoreId(todo.id)) {
      throw new Error('Invalid to-do identifier.');
    }
    if (!cleanText) {
      throw new Error('To-do text cannot be empty.');
    }

    if (isNew) {
      await ensureUserProfileDoc(buildStudentUser(currentUser));
      try {
        await setDoc(docRef, {
          id: todo.id,
          userId: todo.userId,
          text: cleanText,
          completed: Boolean(todo.completed),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (createErr) {
        const code = getFirebaseErrorCode(createErr);
        if (code === 'already-exists' || code === 'permission-denied') {
          const serverSnap = await getDocFromServer(docRef);
          if (serverSnap.exists()) {
            await updateDoc(docRef, {
              text: cleanText,
              completed: Boolean(todo.completed),
              updatedAt: serverTimestamp(),
            });
            return;
          }
        }
        throw createErr;
      }
    } else {
      try {
        await updateDoc(docRef, {
          text: cleanText,
          completed: Boolean(todo.completed),
          updatedAt: serverTimestamp(),
        });
      } catch (updateErr) {
        if (getFirebaseErrorCode(updateErr) === 'not-found') {
          const serverSnap = await getDocFromServer(docRef);
          if (!serverSnap.exists()) {
            await ensureUserProfileDoc(buildStudentUser(currentUser));
            await setDoc(docRef, {
              id: todo.id,
              userId: todo.userId,
              text: cleanText,
              completed: Boolean(todo.completed),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            return;
          }
        }
        throw updateErr;
      }
    }
  } catch (error) {
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      path
    );
  }
}

export async function toggleTodoInFirestore(
  userId: string,
  todoId: string,
  completed: boolean
): Promise<void> {
  const path = `users/${userId}/todos/${todoId}`;
  const docRef = doc(db, `users/${userId}/todos`, todoId);
  try {
    assertVerifiedCurrentUser(userId);
    if (!isValidFirestoreId(todoId)) {
      throw new Error('Invalid to-do identifier.');
    }
    await updateDoc(docRef, {
      completed: Boolean(completed),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTodoFromFirestore(
  userId: string,
  todoId: string
): Promise<void> {
  const path = `users/${userId}/todos/${todoId}`;
  const docRef = doc(db, `users/${userId}/todos`, todoId);
  try {
    assertVerifiedCurrentUser(userId);
    if (!isValidFirestoreId(todoId)) {
      throw new Error('Invalid to-do identifier.');
    }
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

/* -------------------------------------------------------------------------- */
/*  Pomodoro Focus Statistics (persisted per student in Firestore)            */
/* -------------------------------------------------------------------------- */

export interface PersistedPomodoroStats {
  completedSessions: number;
  totalFocusMinutes: number;
  lastSessionDate: string;
}

export function subscribePomodoroStats(
  userId: string,
  onData: (stats: PersistedPomodoroStats | null) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/pomodoro/stats`;
  try {
    assertVerifiedCurrentUser(userId);
  } catch (err) {
    onError(err instanceof Error ? err : new Error(String(err)));
    return () => {};
  }

  const docRef = doc(db, `users/${userId}/pomodoro`, 'stats');

  return onSnapshot(
    docRef,
    (snapshot) => {
      if (!snapshot.exists()) {
        onData(null);
        return;
      }
      const data = snapshot.data();
      onData({
        completedSessions: Math.max(0, Math.floor(Number(data.completedSessions) || 0)),
        totalFocusMinutes: Math.max(0, Math.floor(Number(data.totalFocusMinutes) || 0)),
        lastSessionDate: String(data.lastSessionDate ?? ''),
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function savePomodoroStatsToFirestore(
  userId: string,
  stats: PersistedPomodoroStats
): Promise<void> {
  const path = `users/${userId}/pomodoro/stats`;
  const docRef = doc(db, `users/${userId}/pomodoro`, 'stats');

  const completedSessions = Math.min(
    100000,
    Math.max(0, Math.floor(Number(stats.completedSessions) || 0))
  );
  const rawMinutes = Math.min(
    1000000,
    Math.max(0, Math.floor(Number(stats.totalFocusMinutes) || 0))
  );
  const totalFocusMinutes =
    completedSessions === 0
      ? 0
      : Math.min(completedSessions * 180, Math.max(completedSessions, rawMinutes));
  const rawDate = String(stats.lastSessionDate ?? '').trim().slice(0, 20);
  const lastSessionDate = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(
    rawDate
  )
    ? rawDate
    : '';

  const sanitized = {
    completedSessions,
    totalFocusMinutes,
    lastSessionDate,
  };

  try {
    const currentUser = assertVerifiedCurrentUser(userId);
    await ensureUserProfileDoc(buildStudentUser(currentUser));

    await runTransaction(db, async (transaction) => {
      const existingSnap = await transaction.get(docRef);
      if (existingSnap.exists()) {
        const existingData = existingSnap.data();
        const serverSessions = Math.min(
          100000,
          Math.max(0, Math.floor(Number(existingData.completedSessions) || 0))
        );
        const serverMinutes = Math.min(
          1000000,
          Math.max(0, Math.floor(Number(existingData.totalFocusMinutes) || 0))
        );
        const serverDateRaw = String(existingData.lastSessionDate ?? '').trim();
        const serverDate = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(
          serverDateRaw
        )
          ? serverDateRaw
          : '';

        const rawMergedSessions = Math.max(sanitized.completedSessions, serverSessions);
        const mergedMinutes =
          rawMergedSessions === 0 && serverMinutes === 0
            ? 0
            : Math.min(
                1000000,
                Math.max(serverMinutes, sanitized.totalFocusMinutes, rawMergedSessions)
              );
        const mergedSessions = Math.min(
          100000,
          Math.max(
            rawMergedSessions,
            mergedMinutes > 0 ? Math.ceil(mergedMinutes / 180) : 0
          )
        );
        const mergedDate =
          sanitized.lastSessionDate && (!serverDate || sanitized.lastSessionDate >= serverDate)
            ? sanitized.lastSessionDate
            : serverDate;

        transaction.update(docRef, {
          completedSessions: mergedSessions,
          totalFocusMinutes: mergedMinutes,
          lastSessionDate: mergedDate,
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.set(docRef, {
          userId,
          ...sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/* -------------------------------------------------------------------------- */
/*  Weekly Study Plan (persisted per student in Firestore)                    */
/* -------------------------------------------------------------------------- */

export function isLegacyStudyPlanExceedingLimits(plan: StudyPlanResponse): boolean {
  if (!plan || !Array.isArray(plan.days)) return false;
  if (plan.days.length > STUDY_PLAN_MAX_DAYS) return true;
  return plan.days.some(
    (d) => Array.isArray(d?.tasks) && d.tasks.length > STUDY_PLAN_MAX_TASKS_PER_DAY
  );
}

export function sanitizeStudyPlanForFirestore(
  plan: StudyPlanResponse
): StudyPlanResponse {
  return {
    summary: String(plan.summary ?? '').trim().slice(0, 1000),
    days: (Array.isArray(plan.days) ? plan.days : [])
      .slice(0, STUDY_PLAN_MAX_DAYS)
      .map((d, idx) => ({
        day: String(d?.day ?? '').trim().slice(0, 40) || `Day ${idx + 1}`,
        dateLabel: String(d?.dateLabel ?? '').trim().slice(0, 60),
        focus: String(d?.focus ?? '').trim().slice(0, 200),
        tasks: (Array.isArray(d?.tasks) ? d.tasks : [])
          .slice(0, STUDY_PLAN_MAX_TASKS_PER_DAY)
          .map((t) => ({
            assignmentTitle:
              String(t?.assignmentTitle ?? '').trim().slice(0, 120) ||
              'Study focus block',
            subject: String(t?.subject ?? '').trim().slice(0, 80) || 'General',
            duration: String(t?.duration ?? '').trim().slice(0, 40) || '30 min',
            tip: String(t?.tip ?? '').trim().slice(0, 300),
          })),
      })),
  };
}

export interface StudyPlanServerMeta {
  serverVersion: string | null;
  serverExists: boolean;
  hasPendingWrites: boolean;
}

export function subscribeStudyPlan(
  userId: string,
  onData: (plan: StudyPlanResponse | null, meta?: StudyPlanServerMeta) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/studyPlans/current`;
  try {
    assertVerifiedCurrentUser(userId);
  } catch (err) {
    onError(err instanceof Error ? err : new Error(String(err)));
    return () => {};
  }

  const docRef = doc(db, `users/${userId}/studyPlans`, 'current');

  return onSnapshot(
    docRef,
    (snapshot) => {
      const hasPendingWrites = Boolean(snapshot.metadata?.hasPendingWrites);
      if (!snapshot.exists()) {
        onData(null, {
          serverVersion: null,
          serverExists: false,
          hasPendingWrites,
        });
        return;
      }
      // Preserve existing legacy plans on read without truncation
      const data = snapshot.data();
      const extractedVersion = hasPendingWrites
        ? { token: null }
        : extractServerVersion(data.updatedAt);
      onData(
        {
          summary: String(data.summary ?? ''),
          days: Array.isArray(data.days) ? data.days : [],
        },
        {
          serverVersion: extractedVersion.token,
          serverExists: true,
          hasPendingWrites,
        }
      );
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export interface StudyPlanSaveConcurrencyOptions {
  baseServerVersion?: string | null;
  basePlanExists?: boolean;
  allowLegacyTimestampOverwrite?: boolean;
  expectedLegacyServerPlan?: StudyPlanResponse | null;
}

export async function saveStudyPlanToFirestore(
  userId: string,
  plan: StudyPlanResponse,
  concurrency?: StudyPlanSaveConcurrencyOptions | string
): Promise<{ status: 'saved' | 'unchanged'; serverVersion: string | null }> {
  const path = `users/${userId}/studyPlans/current`;
  const docRef = doc(db, `users/${userId}/studyPlans`, 'current');
  const options: StudyPlanSaveConcurrencyOptions =
    typeof concurrency === 'object' && concurrency !== null
      ? concurrency
      : {};

  try {
    const currentUser = assertVerifiedCurrentUser(userId);
    if (isLegacyStudyPlanExceedingLimits(plan)) {
      throw new Error(
        'This saved study plan uses an older layout (more than 7 days or 2 study blocks per day). Your saved tasks remain intact locally—tap "Plan my week" to sync an updated 7-day plan.'
      );
    }

    const sanitized = sanitizeStudyPlanForFirestore(plan);
    await ensureUserProfileDoc(buildStudentUser(currentUser));

    return await runTransaction(db, async (transaction) => {
      // Always re-read and re-evaluate against the authoritative server timestamp on every retry
      const existingSnap = await transaction.get(docRef);
      const serverExists = existingSnap.exists();
      const existingData = serverExists ? existingSnap.data() : undefined;
      const serverPlan: StudyPlanResponse | null = existingData
        ? {
            summary: String(existingData.summary ?? ''),
            days: Array.isArray(existingData.days) ? existingData.days : [],
          }
        : null;

      const decision = evaluateStudyPlanWrite({
        serverExists,
        serverUpdatedAt: existingData?.updatedAt,
        serverPlan,
        incomingPlan: sanitized,
        baseServerVersion: options.baseServerVersion,
        basePlanExists: options.basePlanExists,
        allowLegacyTimestampOverwrite: options.allowLegacyTimestampOverwrite,
        expectedLegacyServerPlan: options.expectedLegacyServerPlan,
      });

      if (decision.action === 'conflict') {
        throw new StudyPlanConflictError(decision);
      }

      if (decision.action === 'unchanged') {
        return {
          status: 'unchanged' as const,
          serverVersion: decision.serverVersion,
        };
      }

      if (decision.action === 'update') {
        transaction.update(docRef, {
          summary: sanitized.summary,
          days: sanitized.days,
          updatedAt: serverTimestamp(),
        });
      } else {
        transaction.set(docRef, {
          userId,
          summary: sanitized.summary,
          days: sanitized.days,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      return {
        status: 'saved' as const,
        serverVersion: null,
      };
    });
  } catch (error) {
    if (isStudyPlanConflictError(error)) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
