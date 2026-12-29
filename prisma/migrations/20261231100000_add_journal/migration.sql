-- CreateEnum
CREATE TYPE "JournalPostStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateTable
CREATE TABLE "JournalCategory" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "hidden" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JournalCategory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JournalPost" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL DEFAULT '',
    "categoryId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "JournalPostStatus" NOT NULL DEFAULT 'DRAFT',
    "metaDescription" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "JournalPost_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JournalCategory_slug_key" ON "JournalCategory"("slug");
CREATE UNIQUE INDEX "JournalPost_slug_key" ON "JournalPost"("slug");
CREATE INDEX "JournalPost_status_publishedAt_idx" ON "JournalPost"("status", "publishedAt");
CREATE INDEX "JournalPost_categoryId_idx" ON "JournalPost"("categoryId");

-- AddForeignKey
ALTER TABLE "JournalPost" ADD CONSTRAINT "JournalPost_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "JournalCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Seed: the six starting categories
INSERT INTO "JournalCategory" ("id", "slug", "name", "hidden", "sortOrder", "updatedAt") VALUES
  ('jc_beginners_guides', 'beginners-guides', 'Beginner''s Guides', false, 1, CURRENT_TIMESTAMP),
  ('jc_rituals_mantras', 'rituals-mantras', 'Rituals & Mantras', false, 2, CURRENT_TIMESTAMP),
  ('jc_festivals_muhurat', 'festivals-muhurat', 'Festivals & Muhurat', false, 3, CURRENT_TIMESTAMP),
  ('jc_care_cleaning', 'care-cleaning', 'Care & Cleaning', false, 4, CURRENT_TIMESTAMP),
  ('jc_certificates_trust', 'certificates-trust', 'Certificates & Trust', false, 5, CURRENT_TIMESTAMP),
  ('jc_stories_meaning', 'stories-meaning', 'Stories & Meaning', false, 6, CURRENT_TIMESTAMP);

-- Seed: test drafts only (DRAFT is never visible to visitors). Delete from the admin panel.
INSERT INTO "JournalPost" ("id", "slug", "title", "summary", "body", "categoryId", "publishedAt", "status", "metaDescription", "updatedAt") VALUES
  ('jp_test_draft_1', 'test-draft-1', 'TEST DRAFT - not a real article', 'Placeholder used to check the editor. Delete me.', '<p>TEST DRAFT. Delete this post and write a real one.</p>', 'jc_beginners_guides', CURRENT_TIMESTAMP, 'DRAFT', '', CURRENT_TIMESTAMP),
  ('jp_test_draft_2', 'test-draft-2', 'TEST DRAFT 2 - not a real article', 'Second placeholder. Delete me.', '<h2>Heading</h2><p>TEST DRAFT. Delete this post.</p><div class="note">Note box sample.</div>', 'jc_rituals_mantras', CURRENT_TIMESTAMP, 'DRAFT', '', CURRENT_TIMESTAMP);
