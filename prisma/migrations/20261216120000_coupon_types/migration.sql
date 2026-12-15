-- CreateEnum
CREATE TYPE "CouponType" AS ENUM ('PERCENT', 'FLAT', 'BUY_X_GET_Y', 'FREE_GIFT');

-- AlterTable: existing coupons stay whole-cart percentage coupons
ALTER TABLE "Coupon"
  ADD COLUMN "type" "CouponType" NOT NULL DEFAULT 'PERCENT',
  ADD COLUMN "discountFlat" DECIMAL(10,2),
  ADD COLUMN "productIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "categories" "CategoryType"[] DEFAULT ARRAY[]::"CategoryType"[],
  ADD COLUMN "buyQty" INTEGER,
  ADD COLUMN "getQty" INTEGER,
  ADD COLUMN "minItems" INTEGER,
  ADD COLUMN "giftVariantId" TEXT;
ALTER TABLE "Coupon" ALTER COLUMN "discountPercent" SET DEFAULT 0;

-- AlterTable
ALTER TABLE "OrderItem" ADD COLUMN "isFree" BOOLEAN NOT NULL DEFAULT false;

-- AddForeignKey
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_giftVariantId_fkey"
  FOREIGN KEY ("giftVariantId") REFERENCES "ProductVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
