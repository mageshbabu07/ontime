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
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { Assignment, Priority, StudentUser } from './types';
import {
  DESCRIPTION_MAX_LENGTH,
  DUE_DATE_MAX_LENGTH,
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
  throw new Error(JSON.stringify(errInfo));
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
      const cleanEmail = (user.email || auth.currentUser?.email || '')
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

  // Enforce blueprint volumetric constraints prior to write
  const sanitized = {
    subject: assignment.subject.trim().slice(0, SUBJECT_MAX_LENGTH),
    title: assignment.title.trim().slice(0, TITLE_MAX_LENGTH),
    description: assignment.description.trim().slice(0, DESCRIPTION_MAX_LENGTH),
    dueDate: assignment.dueDate.trim().slice(0, DUE_DATE_MAX_LENGTH),
    priority: assignment.priority,
    completed: Boolean(assignment.completed),
  };

  try {
    if (isNew) {
      if (auth.currentUser && auth.currentUser.uid === assignment.userId) {
        await ensureUserProfileDoc(buildStudentUser(auth.currentUser));
      }
      await setDoc(docRef, {
        id: assignment.id,
        userId: assignment.userId,
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(docRef, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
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
    await deleteDoc(docRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
