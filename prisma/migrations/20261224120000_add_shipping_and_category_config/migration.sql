-- CreateEnum
CREATE TYPE "ShippingStatus" AS ENUM ('PICKUP_PENDING', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'DELIVERED', 'DELIVERY_FAILED', 'RETURNING');

-- CreateEnum
CREATE TYPE "CategoryStatus" AS ENUM ('LIVE', 'COMING_SOON', 'INACTIVE');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN "courier" TEXT,
ADD COLUMN "awb" TEXT,
ADD COLUMN "shippingStatus" "ShippingStatus",
ADD COLUMN "shippingNote" TEXT,
ADD COLUMN "shippingUpdatedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Order_awb_idx" ON "Order"("awb");

-- CreateTable
CREATE TABLE "CategoryConfig" (
    "type" "CategoryType" NOT NULL,
    "status" "CategoryStatus" NOT NULL DEFAULT 'LIVE',
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CategoryConfig_pkey" PRIMARY KEY ("type")
);
