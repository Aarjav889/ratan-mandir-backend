ALTER TABLE "Product" ADD COLUMN "benefits" TEXT,
ADD COLUMN "certificateInfo" TEXT,
ADD COLUMN "certificateImageUrl" TEXT,
ADD COLUMN "seeks" TEXT[] DEFAULT ARRAY[]::TEXT[];
