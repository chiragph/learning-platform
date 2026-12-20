# Admin and student community features

This is local feature-branch code. The database changes and account setup need separate release approval. Earlier handoff sections describing the admin dashboard as a preview are historical.

## Access

- `/login` routes users by their stored role. Public registration creates students only. The admin shell verifies `scope=admin` on the server and rechecks it in the browser. API handlers require a current admin login. Admin sessions use `decode_admin_session` alongside the existing role cookies. Old sessions cannot acquire admin privileges from a role change.
- After an approved migration, `npm run admin:provision` in the backend creates one new administrator with `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` from a secure environment. Use a new email and 12–1024 character password. This writes to the configured database. Never use this against production without separate authorization. No admin is seeded or promoted automatically.
- Admin pages include overview, users, instructors, courses, analytics, activity, profile and settings. The matching `/api/admin` GET resources include `overview`, `users`, `instructors`, `courses`, `analytics`, `activity`, `account`, `settings` and `filter-options`. PATCH supports account name, user status and course archive state. Suspension expires sessions and blocks login. Admin accounts cannot be suspended here. Archive and restore update the shared workspace revision and delivery state together. Instructor attribution uses the original creator. Both instructors retain shared edit access.
- Registrations and publication events come from existing records. The new log captures admin mutations going forward. Activity uses each participating student's latest progress update. Progress counts are current snapshots of that cohort. Registrations, quiz attempts and submissions use recorded dates. The instructor-specific active student metric is unavailable. Instructor provisioning remains an operator task.

## Announcements

At `/admin/announcements`, create, preview, edit, archive or restore plain text and an optional PNG, JPEG or WebP with alternative text. The 500 KB image cap applies before base64 encoding. Images reside in PostgreSQL and use protected routes. The device's local start and optional end convert to UTC. The end is exclusive. Set a limit of 1–100 qualifying logins per student or leave it blank for every login.

Admin GET and POST use `/api/admin/announcements`. PATCH by ID requires the current revision. The student shell POSTs to `/api/community/announcements/arrival` once mounted. Each authenticated session can claim one batch. Counts measure server delivery, so a lost response can consume a view. GET on the collection lists active announcements under the bell, including previously read messages. POST to `:id/acknowledge` stops reminders for that student. Editing or restoring keeps existing counts and acknowledgements. Create a new notice for a fresh audience. A failed announcement request leaves the workspace usable.

## Leaderboard

Students join with an alias. After joining, **Share profile name** copies the displayed name from the current browser to both student and admin rankings. Existing members stay anonymous unless they opt in. Profile edits stay local until the student selects **Update shared name**. **Use alias** clears the shared copy, including while rankings are paused. Leaving also clears the copy. Account names and email addresses are never used as automatic leaderboard labels.

The name-sharing update requires the additive `20261220204500_leaderboard_display_name` migration before deploying this backend. It adds a nullable `users.rank_display_name` column without backfilling names. PATCH `/api/community/leaderboard` accepts a separate `{ displayName: string | null }` change for the signed-in participant. Both leaderboard responses use the optional `displayName` for display and retain `alias` for stable ordering and fallback.

At `/admin/leaderboard`, enable or disable student access. Default is disabled. Students at `/leaderboard` can view personal XP and opt into sharing their generated alias, completed course count, rank and XP. GET and PATCH use `/api/admin/leaderboard` (enabled) and `/api/community/leaderboard` (joined). The top 50 opted-in, active students with positive XP appear. Equal scores share rank.

Scores derive from current live courses. Each stable reference earns points once. Lessons earn 10, quizzes with a server-graded best of 70–99% earn 20 and 100% earns 30, completed labs with passing browser evidence earn 30, and completed workshops with a reviewed submission earn 50. Completing all qualifying activities adds 100 per course. Changes to publication or review state can change scores. Lesson and lab evidence is self-reported, so these rankings are for motivation only.

## Release checks

Review the additive `20261220000000_admin_community` migration before applying it. Existing sessions and roles are preserved. Verify an isolated local PostgreSQL database before setting `TEST_DATABASE_URL` for `npm run test:learning:integration`. This command creates and removes a disposable schema and includes the community integration tests. Run both package builds, unit tests, lint, backend HTTP tests and browser checks. Deploy the migration before the matching API, then deploy the frontend. Leave leaderboard visibility off until reviewed.
