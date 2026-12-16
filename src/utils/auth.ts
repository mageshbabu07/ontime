import type { ActionCodeSettings } from 'firebase/auth';
import type { StudentUser } from '../types';
import { sanitizeUiErrorMessage } from './errorSanitization';

export const AUTH_NAME_MAX_LENGTH = 80;
export const AUTH_EMAIL_MAX_LENGTH = 160;
export const VERIFY_EMAIL_PATH = '/verify-email';

export interface FirebaseUserLike {
  uid: string;
  displayName?: string | null;
  email?: string | null;
  emailVerified: boolean;
  providerData?: Array<{ providerId?: string | null }>;
}

export interface EmailActionParams {
  isVerifyRoute: boolean;
  mode: string | null;
  oobCode: string | null;
  continueUrl: string | null;
}

export interface ActionCodeErrorInfo {
  kind: 'expired' | 'invalid' | 'generic';
  message: string;
}

/**
 * Builds Firebase ActionCodeSettings targeting ONTIME's custom verification route.
 */
export function buildVerificationActionCodeSettings(origin?: string): ActionCodeSettings {
  const resolvedOrigin =
    (origin ?? (typeof window !== 'undefined' ? window.location.origin : '')).replace(/\/+$/, '');
  const url = resolvedOrigin ? `${resolvedOrigin}${VERIFY_EMAIL_PATH}` : VERIFY_EMAIL_PATH;
  return {
    url,
    handleCodeInApp: true,
  };
}

/**
 * Restricts an auth `continueUrl` parameter to safe same-origin HTTP(S) URLs
 * or relative app paths (blocking open redirects and javascript:/data: URIs).
 */
export function sanitizeSameOriginContinueUrl(
  raw: string | null | undefined,
  expectedOrigin?: string
): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1F\x7F]/.test(trimmed)) {
    return null;
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
      return null;
    }
    return trimmed;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }

  const baseOrigin = (
    expectedOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  ).trim();
  if (!baseOrigin) {
    return null;
  }

  try {
    const resolvedBase = new URL(baseOrigin);
    if (parsed.origin !== resolvedBase.origin) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Detects whether the current URL is the custom verification page or carries a
 * Firebase email verification action code (`mode=verifyEmail&oobCode=...`).
 */
export function parseEmailActionParams(
  pathname: string,
  search: string,
  origin?: string
): EmailActionParams {
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search);
  const mode = params.get('mode');
  const rawCode = params.get('oobCode');
  const oobCode = rawCode ? rawCode.trim() || null : null;
  const continueUrl = sanitizeSameOriginContinueUrl(
    params.get('continueUrl'),
    origin
  );

  const isVerifyRoute =
    cleanPath === VERIFY_EMAIL_PATH ||
    mode === 'verifyEmail' ||
    Boolean(oobCode && (!mode || mode === 'verifyEmail'));

  return {
    isVerifyRoute,
    mode,
    oobCode,
    continueUrl,
  };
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
 * Classifies Firebase email action code errors (expired, invalid/already-used, generic).
 */
export function formatActionCodeError(error: unknown): ActionCodeErrorInfo {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';

  if (code === 'auth/expired-action-code') {
    return {
      kind: 'expired',
      message:
        'This verification link has expired. Please request a new verification email to activate your ONTIME account.',
    };
  }

  if (code === 'auth/invalid-action-code') {
    return {
      kind: 'invalid',
      message:
        'This verification link is invalid or has already been used. If you already verified your email, sign in to continue.',
    };
  }

  return {
    kind: 'generic',
    message: formatFirebaseAuthError(error),
  };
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
      case 'auth/expired-action-code':
        return 'This verification link has expired. Please request a new verification email.';
      case 'auth/invalid-action-code':
        return 'This verification link is invalid or has already been used.';
      case 'auth/requires-recent-login':
        return 'Please sign in again before performing this action.';
      default:
        break;
    }
  }

  if (error instanceof Error && error.message) {
    return sanitizeUiErrorMessage(
      error.message,
      'Authentication failed. Please try again.'
    );
  }
  return 'Authentication failed. Please try again.';
}
