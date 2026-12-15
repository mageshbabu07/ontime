import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAccessDashboard,
  formatFirebaseAuthError,
  toStudentUser,
  validateEmailAddress,
} from './auth';

test('toStudentUser maps Firebase password and Google users cleanly', () => {
  const passwordUser = toStudentUser({
    uid: 'uid_pw_1',
    displayName: 'Jordan Kim',
    email: 'jordan@campus.edu',
    emailVerified: true,
    providerData: [{ providerId: 'password' }],
  });
  assert.deepEqual(passwordUser, {
    uid: 'uid_pw_1',
    name: 'Jordan Kim',
    email: 'jordan@campus.edu',
    emailVerified: true,
    authProvider: 'password',
  });

  const googleUser = toStudentUser({
    uid: 'uid_g_1',
    displayName: null,
    email: 'alex.rivera@gmail.com',
    emailVerified: true,
    providerData: [{ providerId: 'google.com' }],
  });
  assert.equal(googleUser.name, 'alex.rivera');
  assert.equal(googleUser.authProvider, 'google');
});

test('canAccessDashboard strictly enforces Firebase emailVerified', () => {
  assert.equal(canAccessDashboard(null), false);
  assert.equal(canAccessDashboard(undefined), false);
  assert.equal(canAccessDashboard({ emailVerified: false }), false);
  assert.equal(canAccessDashboard({ emailVerified: true }), true);
});

test('validateEmailAddress validates empty, malformed, and valid emails', () => {
  assert.equal(validateEmailAddress('  '), 'Email address is required.');
  assert.equal(validateEmailAddress('not-an-email'), 'Enter a valid email address.');
  assert.equal(validateEmailAddress('student@campus.edu'), undefined);
});

test('formatFirebaseAuthError maps common Firebase error codes', () => {
  assert.equal(
    formatFirebaseAuthError({ code: 'auth/invalid-credential' }),
    'Invalid email or password.'
  );
  assert.equal(
    formatFirebaseAuthError({ code: 'auth/email-already-in-use' }),
    'An account with this email already exists. Try signing in instead.'
  );
  assert.equal(
    formatFirebaseAuthError({ code: 'auth/operation-not-allowed' }),
    'Email/Password sign-in is not enabled yet in Firebase Authentication Console.'
  );
  assert.equal(
    formatFirebaseAuthError(new Error('Custom auth issue')),
    'Custom auth issue'
  );
});
