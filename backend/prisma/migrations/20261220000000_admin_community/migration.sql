ALTER TABLE "users" ADD COLUMN "suspended_at" TIMESTAMPTZ(3),
  ADD COLUMN "rankOptIn" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "sessions" ADD COLUMN "adminLogin" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "announcementsChecked" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "Announcement" (
  "id" UUID PRIMARY KEY,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "image" TEXT,
  "alt" TEXT NOT NULL,
  "startsAt" TIMESTAMPTZ(3) NOT NULL,
  "endsAt" TIMESTAMPTZ(3),
  "maxViews" INTEGER,
  "archived" BOOLEAN NOT NULL DEFAULT false,
  "revision" INTEGER NOT NULL DEFAULT 1,
  CHECK ("endsAt" > "startsAt"),
  CHECK ("maxViews" BETWEEN 1 AND 100)
);
CREATE INDEX "Announcement_archived_startsAt_idx" ON "Announcement"("archived", "startsAt");
CREATE TABLE "AnnouncementReceipt" (
  "announcementId" UUID NOT NULL REFERENCES "Announcement"("id") ON UPDATE CASCADE,
  "userId" UUID NOT NULL REFERENCES "users"("id") ON UPDATE CASCADE,
  "views" INTEGER NOT NULL DEFAULT 0,
  "acknowledged" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("announcementId", "userId")
);
CREATE TABLE "CommunitySettings" (
  "id" INTEGER PRIMARY KEY DEFAULT 1 CHECK ("id" = 1),
  "enabled" BOOLEAN NOT NULL DEFAULT false
);
CREATE TABLE "AdminEvent" (
  "id" UUID PRIMARY KEY,
  "actorId" UUID NOT NULL REFERENCES "users"("id") ON UPDATE CASCADE,
  "type" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "description" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "AdminEvent_createdAt_idx" ON "AdminEvent"("createdAt");
