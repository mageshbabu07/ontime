import test from 'node:test';
import assert from 'node:assert/strict';
import { handleFirestoreError, OperationType, isLegacyStudyPlanExceedingLimits, sanitizeStudyPlanForFirestore } from '../firebase';
import { isRetryableNetworkError } from './syncQueue';

test('handleFirestoreError preserves original Firebase error code on thrown error object', () => {
  const original = new Error('Unavailable backend');
  (original as { code?: string }).code = 'unavailable';

  try {
    handleFirestoreError(original, OperationType.WRITE, 'users/u1/studyPlans/current');
    assert.fail('Expected error to be thrown');
  } catch (err: unknown) {
    assert.ok(err instanceof Error);
    assert.equal((err as { code?: string }).code, 'unavailable');
  }
});

test('isRetryableNetworkError correctly classifies error codes and messages', () => {
  // Transient error codes
  const errUnavailable = new Error('Service unavailable');
  (errUnavailable as { code?: string }).code = 'unavailable';
  assert.equal(isRetryableNetworkError(errUnavailable), true);

  const errDeadline = new Error('Deadline exceeded');
  (errDeadline as { code?: string }).code = 'deadline-exceeded';
  assert.equal(isRetryableNetworkError(errDeadline), true);

  // Non-retryable error codes
  const errPerm = new Error('Permission denied');
  (errPerm as { code?: string }).code = 'permission-denied';
  assert.equal(isRetryableNetworkError(errPerm), false);

  const errConflict = new Error('Conflict');
  (errConflict as { code?: string }).code = 'study-plan-conflict';
  assert.equal(isRetryableNetworkError(errConflict), false);

  // Fallback message check
  assert.equal(isRetryableNetworkError(new Error('Network request failed')), true);
  assert.equal(isRetryableNetworkError(new Error('permission-denied error')), false);
});

test('Study plan sanitizer and legacy limit checks enforce 7x2 bounds correctly', () => {
  const validPlan = {
    summary: 'Summary',
    days: [
      {
        day: 'Monday',
        dateLabel: 'Dec 15',
        focus: 'Math',
        tasks: [
          { assignmentTitle: 'Task 1', subject: 'Math', duration: '30m', tip: 'Tip' },
        ],
      },
    ],
  };

  assert.equal(isLegacyStudyPlanExceedingLimits(validPlan), false);

  const oversizedDaysPlan = {
    summary: 'Summary',
    days: Array(8).fill({
      day: 'Day',
      dateLabel: '',
      focus: '',
      tasks: [],
    }),
  };
  assert.equal(isLegacyStudyPlanExceedingLimits(oversizedDaysPlan), true);

  const oversizedTasksPlan = {
    summary: 'Summary',
    days: [
      {
        day: 'Monday',
        dateLabel: '',
        focus: '',
        tasks: Array(3).fill({ assignmentTitle: 'T', subject: 'S', duration: '30m', tip: '' }),
      },
    ],
  };
  assert.equal(isLegacyStudyPlanExceedingLimits(oversizedTasksPlan), true);

  const sanitized = sanitizeStudyPlanForFirestore(oversizedTasksPlan);
  assert.equal(sanitized.days[0].tasks.length, 2);
});
