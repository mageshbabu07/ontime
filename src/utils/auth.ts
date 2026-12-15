import type { StudentUser } from '../types';

export const AUTH_NAME_MAX_LENGTH = 80;
export const AUTH_EMAIL_MAX_LENGTH = 160;

export interface FirebaseUserLike {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  emailVerified: boolean;
  providerData?: Array<{ providerId?: string | null }>;
}

/**
 * Maps a Firebase Auth user snapshot to the application StudentUser shape.
 */
export function toStudentUser(fbUser: FirebaseUserLike): StudentUser {
  const email = (fbUser.email || '').trim().slice(0, AUTH_EMAIL_MAX_LENGTH);
  const fallbackName = email ? email.split('@')[0] : 'Student';
  const name =
    (fbUser.displayName || fallbackName || 'Student')
      .trim()
      .slice(0, AUTH_NAME_MAX_LENGTH) || 'Student';

  const hasGoogleProvider = Boolean(
    fbUser.providerData?.some((provider) => provider.providerId === 'google.com')
  );

  return {
    uid: fbUser.uid,
    name,
    email,
    emailVerified: Boolean(fbUser.emailVerified),
    authProvider: hasGoogleProvider ? 'google' : 'password',
  };
}

/**
 * Only verified Firebase Auth users are permitted into the student dashboard.
 */
export function canAccessDashboard(
  fbUser: Pick<FirebaseUserLike, 'emailVerified'> | null | undefined
): boolean {
  return Boolean(fbUser && fbUser.emailVerified);
}

/**
 * Validates an email address input for login, registration, and password reset.
 */
export function validateEmailAddress(
  email: string,
  requiredMessage = 'Email address is required.'
): string | undefined {
  const trimmed = email.trim();
  if (!trimmed) {
    return requiredMessage;
  }
  if (
    trimmed.length > AUTH_EMAIL_MAX_LENGTH ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)
  ) {
    return 'Enter a valid email address.';
  }
  return undefined;
}

/**
 * Converts Firebase Authentication error codes into clear, student-friendly copy.
 */
export function formatFirebaseAuthError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const code = String((error as { code?: unknown }).code || '');
    switch (code) {
      case 'auth/invalid-email':
        return 'Please enter a valid email address.';
      case 'auth/user-disabled':
        return 'This student account has been disabled.';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'Invalid email or password.';
      case 'auth/email-already-in-use':
        return 'An account with this email already exists. Try signing in instead.';
      case 'auth/weak-password':
        return 'Password must be at least 6 characters.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a few minutes and try again.';
      case 'auth/network-request-failed':
        return 'Network error. Please check your internet connection and try again.';
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return 'Google sign-in popup was closed before completing.';
      case 'auth/popup-blocked':
        return 'Popup was blocked by your browser. Please allow popups and try again.';
      case 'auth/operation-not-allowed':
        return 'Email/Password sign-in is not enabled yet in Firebase Authentication Console.';
      case 'auth/requires-recent-login':
        return 'Please sign in again before performing this action.';
      default:
        break;
    }
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Authentication failed. Please try again.';
}
