-- Phone login: email becomes optional, add a unique login mobile.
ALTER TABLE "Customer" ALTER COLUMN "email" DROP NOT NULL;
ALTER TABLE "Customer" ADD COLUMN "loginPhone" TEXT;
CREATE UNIQUE INDEX "Customer_loginPhone_key" ON "Customer"("loginPhone");

-- Backfill loginPhone from phone only when the number is a valid Indian mobile
-- and belongs to exactly one customer. Duplicates/invalid numbers stay NULL, so
-- this can never violate the unique index. Existing data is not modified otherwise.
WITH normalized AS (
  SELECT "id",
         '+91' || right(regexp_replace("phone", '\D', '', 'g'), 10) AS norm
  FROM "Customer"
  WHERE "phone" IS NOT NULL
    AND regexp_replace("phone", '\D', '', 'g') ~ '^(91|0)?[6-9][0-9]{9}$'
),
unique_numbers AS (
  SELECT norm FROM normalized GROUP BY norm HAVING count(*) = 1
)
UPDATE "Customer" c
SET "loginPhone" = n.norm
FROM normalized n
JOIN unique_numbers u ON u.norm = n.norm
WHERE c."id" = n."id";
