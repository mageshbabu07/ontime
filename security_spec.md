# Security Specification — Student Assignment Tracker

## 1. Data Invariants
1. A student profile at `/users/{userId}` can only be read, created, or updated by the verified owner (`request.auth.uid == userId` and `request.auth.token.email_verified == true`).
2. An assignment at `/users/{userId}/assignments/{assignmentId}` can only exist when its parent `/users/{userId}` document exists, and `userId` matches `request.auth.uid`.
3. `createdAt` and `uid`/`userId` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on create/update.
4. No arbitrary extra keys (`hasOnly`) and strict bounded lengths on every string (`subject` 1..80, `title` 1..120, `description` 0..1000, `dueDate` 10..40, `priority` in `['low','medium','high']`).
5. No blanket `list` or `get` reads for signed-in users across other students' records.

## 2. Dirty Dozen Adversarial Payloads
1. Unauthenticated read/write to `/users/u1/assignments/a1` -> `PERMISSION_DENIED`.
2. Unverified email token (`email_verified: false`) writing `/users/u1` -> `PERMISSION_DENIED`.
3. Cross-user read/list on `/users/u2/assignments` by `u1` -> `PERMISSION_DENIED`.
4. Identity spoofing on create: `userId: "u2"` inside `/users/u1/assignments/a1` -> `PERMISSION_DENIED`.
5. Shadow field injection on create (`isAdmin: true` or `role: "admin"`) -> `PERMISSION_DENIED`.
6. Shadow field injection on update (`affectedKeys` includes `userId` or `createdAt`) -> `PERMISSION_DENIED`.
7. Oversized ID poisoning (`assignmentId` > 128 chars or invalid characters) -> `PERMISSION_DENIED`.
8. Oversized string DoS (`title` > 120 chars or `description` > 1000 chars) -> `PERMISSION_DENIED`.
9. Invalid priority enum (`priority: "urgent"`) -> `PERMISSION_DENIED`.
10. Client-forged `createdAt` or `updatedAt` timestamp != `request.time` -> `PERMISSION_DENIED`.
11. Orphaned assignment write when `/users/{userId}` parent does not exist -> `PERMISSION_DENIED`.
12. Wrong type on `completed` (`"true"` string instead of `boolean`) -> `PERMISSION_DENIED`.
