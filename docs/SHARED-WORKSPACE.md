# Shared instructor workspace rollout

## Access and data model

The API checks the authenticated session and stored instructor role on every instructor route. Provisioned instructors can all edit, archive, restore, publish and unpublish any course, read submitted source, draft or publish feedback and inspect course insights. Every login creates an independent expiring session. Scoped logout revokes the presented session. Student progress, quiz attempts and submissions remain scoped to the signed-in student.

One workspace document stores the curriculum. Its unique `workspaceKey` must equal `shared`. The old `ownerId` columns remain in PostgreSQL with their foreign keys. Prisma exposes them as `initializedById` and `createdById` for attribution. They grant no privileges. Course IDs remain global. First access checks for the workspace again under a PostgreSQL advisory transaction lock before seeding courses and immutable versions. Student catalog access can trigger this after an instructor exists.

The workspace revision covers the entire document, including changes to different courses. A stale save returns 409. Refresh and review the saved state before reapplying changes. Review revisions belong to individual submissions. There is no live co-editing. Existing browser draft import can run once at revision zero. Check the first instructor browser for old preview data before opening an untouched workspace.

## Local verification

Install both packages. From `backend/`, run `npm.cmd run prisma:validate`, `npm.cmd run build`, `npm.cmd test`, `npm.cmd run test:e2e` and `npm.cmd run lint`. Set `TEST_DATABASE_URL` in the test process to an isolated local PostgreSQL database on loopback without query parameters. Run `npm.cmd run test:learning:integration`. It creates a random schema, tests a legacy upgrade in a rollback transaction, applies migrations, exercises real HTTP sessions and removes that schema. Never use a tunnel to a shared or production database.

Run frontend tests, lint and build in `frontend/`. The separate `npm.cmd run test:auth:live` in `backend/` uses the running apps and **DATABASE_URL**. It creates and removes a test student. Use only a disposable database with local apps and test credentials. The optional instructor check uses `INSTRUCTOR_EMAIL` and `INSTRUCTOR_BOOTSTRAP_PASSWORD`.

## Production preflight and approval

1. Obtain approval for production access, the release and any account operations. Verify the intended Neon project and branch, a restorable backup and a rollback owner. Rehearse on an isolated copy. Keep a record of counts and workspace revision, course live pointers, publications, quiz attempts, submissions and student progress before and after the migration.
2. Check each proposed instructor privately with the authorized operator. Set the exact `INSTRUCTOR_EMAIL` for each `npm.cmd run instructor:provision -- --check` against the verified target. This read-only account check reports role counts and readiness without printing addresses. Review all existing instructor grants because every instructor gains full access. Resolve unknown accounts before release. A forgotten password needs a separately approved recovery process. The provisioning command cannot reset it.
3. Confirm migration status using the intended direct connection. Verify the three earlier migrations and check for schema drift. Run the following read-only preflight after confirming the learning tables exist.

```sql
SELECT
  (SELECT count(*) FROM instructor_workspaces) AS workspaces,
  (SELECT max(revision) FROM instructor_workspaces) AS revision,
  (SELECT count(*) FROM learning_courses) AS courses,
  (SELECT count(*) FROM learning_publications) AS publications,
  (SELECT count(*) FROM learning_progress) AS progress_records,
  (SELECT count(*) FROM learning_quiz_attempts) AS attempts,
  (SELECT count(*) FROM learning_submissions) AS submissions;
```

4. Stop for multiple workspace rows, courses without a workspace, or unexpected differences between the authoring document and live courses. Reconcile drafts with the owner on a copy before authorizing any correction. The migration rejects the first two cases transactionally. It does not merge documents or recreate course identities.

## Release sequence

1. Build both services from the same approved revision. Render needs the repository root, installed dependencies in both packages and the backend build. Ship `backend/domain/learning.cjs` alongside `backend/dist/`. Run `npm.cmd run start:prod` from `backend/` on Windows or `npm run start:prod` on Linux. Use the platform port, production mode, the intended runtime `DATABASE_URL` and the exact frontend HTTPS origin in `FRONTEND_URL`. Add only known origins to `FRONTEND_ORIGINS`.
2. Pause traffic that could write or initialize the workspace and drain old instances. The migration locks workspace and course tables briefly. With the approved direct `DIRECT_URL`, run `npm run prisma:deploy` once in `backend/` and verify `npm run prisma:status`. Compare the preflight records. Start the new backend before restoring traffic. Avoid mixing old owner-filtered servers with new writers.
3. Build the Vercel project from `frontend/` with the backend HTTPS origin as server-only `API_URL` in the intended environment at build and runtime. Redeploy after changing it. The rewrite and server session helpers append the API path. Keep browser calls same-origin. Never expose database or bootstrap variables to frontend code.
4. Compare direct and proxied `GET /api/health` and `GET /api/health/database`. The second checks only users. Verify anonymous `/api/auth/me?scope=instructor` returns 401. With approved test accounts on staging, repeat the two-device login, shared edit, stale save, publication, feedback and logout tests before opening traffic. Keep production checks read-only unless writes are separately approved.
5. On failure, keep writes paused. Review migration status and sanitized logs, then prefer a forward fix. The additive column can stay in place. The old service restricts visibility by creator and cannot safely serve mixed-creator edits. Keep authoring disabled if reverting binaries. Require separate approval and reconciliation of newer writes before any restore. Never reset data or edit applied migration SQL.

## Diagnosing login failures

Compare the browser Network entry for `POST /api/auth/login` with Vercel and Render logs at the same time. Record only status, timing and a safe request identifier. Do not export request bodies, cookie values or raw browser traces.

- No request or failed fetch suggests browser API support, blocked traffic, TLS, network or proxy failure. The client distinguishes its 15-second timeout. Check backend startup time before changing timeouts.
- A 404 or non-JSON proxy response calls for checking the rewrite and the deployed API origin. A 403 calls for comparing the exact browser Origin and fetch metadata to the Nest policy. Preserve the cross-site rejection.
- A 401 indicates a rejected login or session. A 503 warrants checking backend database availability. Compare direct and proxied health results before drawing conclusions.
- On 200 followed by a redirect back to login, verify the scoped cookie is set and sent, with HttpOnly, Secure in production, SameSite=Lax and path `/`. Compare scoped verification through the proxy and the server-rendered page. Never log the token.
