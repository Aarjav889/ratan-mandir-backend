-- (Product.howToWear was already added by 20261215120000_integer_invoice_number_and_how_to_wear.)

-- Invoice numbers go back to the original RM/<FY>/<NNNN> format
-- (that earlier migration had turned them into plain integers).
ALTER TABLE "Invoice" ALTER COLUMN "invoiceNumber" TYPE TEXT USING "invoiceNumber"::text;
UPDATE "Invoice"
SET "invoiceNumber" = 'RM/' || "financialYear" || '/' || lpad("sequence"::text, 4, '0');
UPDATE "Invoice" SET "data" = jsonb_set("data", '{invoiceNumber}', to_jsonb("invoiceNumber"));
CREATE UNIQUE INDEX IF NOT EXISTS "Invoice_financialYear_sequence_key" ON "Invoice"("financialYear", "sequence");

-- Per-financial-year counters again (replace the single GLOBAL counter).
DELETE FROM "InvoiceCounter";
INSERT INTO "InvoiceCounter" ("financialYear", "lastNumber")
SELECT "financialYear", MAX("sequence") FROM "Invoice" GROUP BY "financialYear";

-- Order: human-friendly numeric order number (1001, 1002, ...)
CREATE SEQUENCE "Order_orderNumber_seq" START 1001;
ALTER TABLE "Order" ADD COLUMN "orderNumber" INTEGER;
UPDATE "Order" o SET "orderNumber" = nextval('"Order_orderNumber_seq"')
FROM (SELECT "id" FROM "Order" ORDER BY "createdAt", "id") s WHERE o."id" = s."id";
ALTER TABLE "Order" ALTER COLUMN "orderNumber" SET DEFAULT nextval('"Order_orderNumber_seq"');
ALTER TABLE "Order" ALTER COLUMN "orderNumber" SET NOT NULL;
ALTER SEQUENCE "Order_orderNumber_seq" OWNED BY "Order"."orderNumber";
CREATE UNIQUE INDEX "Order_orderNumber_key" ON "Order"("orderNumber");

-- Indian pincode directory (filled by scripts/import-pincodes.ts)
CREATE TABLE "Pincode" (
    "pincode" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "state" TEXT NOT NULL,

    CONSTRAINT "Pincode_pkey" PRIMARY KEY ("pincode")
);
