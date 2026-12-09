-- CreateEnum
CREATE TYPE "HeroTheme" AS ENUM ('LIGHT', 'DARK');

-- CreateEnum
CREATE TYPE "TextAlign" AS ENUM ('LEFT', 'CENTER', 'RIGHT');

-- CreateTable
CREATE TABLE "HeroSlide" (
    "id" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "desktopImageUrl" TEXT,
    "mobileImageUrl" TEXT,
    "altText" TEXT NOT NULL DEFAULT '',
    "theme" "HeroTheme" NOT NULL DEFAULT 'LIGHT',
    "textAlign" "TextAlign" NOT NULL DEFAULT 'LEFT',
    "eyebrow" TEXT,
    "heading" TEXT NOT NULL,
    "subtext" TEXT,
    "primaryLabel" TEXT,
    "primaryHref" TEXT,
    "secondaryLabel" TEXT,
    "secondaryHref" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HeroSlide_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CategoryBanner" (
    "id" TEXT NOT NULL,
    "categorySlug" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "desktopImageUrl" TEXT NOT NULL,
    "mobileImageUrl" TEXT NOT NULL,
    "altText" TEXT NOT NULL DEFAULT '',
    "heading" TEXT,
    "subtext" TEXT,
    "linkHref" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CategoryBanner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SiteSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SiteSetting_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "HeroSlide_position_idx" ON "HeroSlide"("position");

-- CreateIndex
CREATE UNIQUE INDEX "CategoryBanner_categorySlug_key" ON "CategoryBanner"("categorySlug");

