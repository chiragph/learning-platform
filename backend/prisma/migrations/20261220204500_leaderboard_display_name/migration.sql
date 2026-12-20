-- Existing participants keep their aliases until they explicitly share a name.
ALTER TABLE "users"
  ADD COLUMN "rank_display_name" VARCHAR(40),
  ADD CONSTRAINT "rank_display_name_requires_membership"
    CHECK ("rank_display_name" IS NULL OR
      ("rankOptIn" AND char_length(btrim("rank_display_name")) BETWEEN 2 AND 40));
