-- Preserve the existing document, revision, creator FKs and all published IDs.
-- Never guess which document to keep if legacy data needs reconciliation.
BEGIN;
LOCK TABLE "instructor_workspaces", "learning_courses" IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF (SELECT count(*) FROM "instructor_workspaces") > 1 THEN
    RAISE EXCEPTION 'Multiple instructor workspaces exist. Reconcile drafts before migrating.';
  END IF;
  IF NOT EXISTS (SELECT FROM "instructor_workspaces")
     AND EXISTS (SELECT FROM "learning_courses") THEN
    RAISE EXCEPTION 'Courses exist without a workspace. Recover the authoring document before migrating.';
  END IF;
END;
$$;

ALTER TABLE "instructor_workspaces"
  ADD COLUMN "workspaceKey" TEXT NOT NULL DEFAULT 'shared',
  ADD CONSTRAINT "shared_workspace_only" CHECK ("workspaceKey" = 'shared');
CREATE UNIQUE INDEX "instructor_workspaces_workspaceKey_key"
  ON "instructor_workspaces" ("workspaceKey");
COMMIT;
