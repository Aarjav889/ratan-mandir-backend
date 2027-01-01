-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "paymentEmail" TEXT,
ADD COLUMN     "paymentPhone" TEXT;

-- CreateIndex
CREATE INDEX "Order_paymentPhone_idx" ON "Order"("paymentPhone");

-- CreateIndex
CREATE INDEX "Order_paymentEmail_idx" ON "Order"("paymentEmail");
