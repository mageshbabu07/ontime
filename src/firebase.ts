import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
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

export async function signInWithGoogle(): Promise<StudentUser> {
  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;
  await user.getIdToken();
  const student: StudentUser = {
    uid: user.uid,
    name: (user.displayName || user.email?.split('@')[0] || 'Student').slice(0, NAME_MAX_LENGTH),
    email: user.email || '',
    authProvider: 'google',
  };
  await ensureUserProfileDoc(student);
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
      const cleanEmail = (user.email || auth.currentUser?.email || '').trim().slice(0, 160);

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
        await ensureUserProfileDoc({
          uid: assignment.userId,
          name: auth.currentUser.displayName || auth.currentUser.email?.split('@')[0] || 'Student',
          email: auth.currentUser.email || '',
          authProvider: 'google',
        });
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
