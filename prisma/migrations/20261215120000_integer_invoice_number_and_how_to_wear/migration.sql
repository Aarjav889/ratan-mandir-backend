-- Product: admin-editable "How to Wear" text
ALTER TABLE "Product" ADD COLUMN "howToWear" TEXT;

-- Invoice numbers become a single running integer.
-- Renumber existing invoices 1..N by issue date.
WITH numbered AS (
  SELECT "id", ROW_NUMBER() OVER (ORDER BY "issuedAt", "id") AS n FROM "Invoice"
)
UPDATE "Invoice" i SET "sequence" = numbered.n
FROM numbered WHERE i."id" = numbered."id";

DROP INDEX "Invoice_financialYear_sequence_key";
DROP INDEX "Invoice_invoiceNumber_key";

UPDATE "Invoice" SET "data" = jsonb_set("data", '{invoiceNumber}', to_jsonb("sequence"));

ALTER TABLE "Invoice" ALTER COLUMN "invoiceNumber" TYPE INTEGER USING "sequence";
CREATE UNIQUE INDEX "Invoice_invoiceNumber_key" ON "Invoice"("invoiceNumber");

-- One global counter replaces the per-financial-year counters.
DELETE FROM "InvoiceCounter";
INSERT INTO "InvoiceCounter" ("financialYear", "lastNumber")
VALUES ('GLOBAL', (SELECT COALESCE(MAX("sequence"), 0) FROM "Invoice"));
