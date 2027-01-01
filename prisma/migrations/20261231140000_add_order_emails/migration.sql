-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "contactEmail" TEXT,
ADD COLUMN     "confirmationEmailSentAt" TIMESTAMP(3),
ADD COLUMN     "shippingEmailsSent" TEXT[] DEFAULT ARRAY[]::TEXT[];
