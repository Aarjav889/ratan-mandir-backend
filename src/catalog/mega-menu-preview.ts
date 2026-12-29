import type { CategoryType, Prisma } from "@prisma/client";
import { firstImageUrl } from "../lib/format";
import type { PrismaService } from "../prisma/prisma.service";
import { RUDRAKSHA_VARIETIES } from "../lib/rudrakshaVarieties";
import { CATEGORY_VARIETIES } from "../lib/categoryVarieties";
import { visibleProductWhere } from "./category-visibility";

export interface MenuPreviewProduct {
  slug: string;
  name: string;
  image: string | null;
}

// Keyed two ways: by CategoryTaxonomyItem.slug (category-level default) AND by
// each subItem's href (variety-specific preview shown while hovering it).
export type MegaMenuPreview = Record<string, MenuPreviewProduct[]>;

// Maps each CategoryType to its CategoryTaxonomyItem.slug (frontend taxonomy).
export const CATEGORY_TYPE_TO_TAXONOMY_SLUG: Record<Exclude<CategoryType, "CUSTOM">, string> = {
  RUDRAKSHA: "rudraksha",
  GEMSTONE: "gemstones", // legacy; hidden from the storefront
  ENERGY_STONE: "energy-stones",
  SPIRITUAL_JEWELLERY: "spiritual-jewellery",
  KARUNGALI: "karungali",
  VASTU: "vastu",
  ZODIAC: "zodiac",
  GIFT_HAMPER: "gifting",
};

const PREVIEW_COUNT_PER_CATEGORY = 3;
const PREVIEW_COUNT_PER_VARIETY = 3;

async function buildVarietyPreview(
  prisma: PrismaService,
  where: Prisma.ProductWhereInput
): Promise<MenuPreviewProduct[]> {
  const products = await prisma.product.findMany({
    where: { AND: [{ isActive: true }, await visibleProductWhere(prisma), where] },
    include: { images: { orderBy: { position: "asc" } } },
    orderBy: [{ isBestseller: "desc" }, { createdAt: "desc" }],
    take: PREVIEW_COUNT_PER_VARIETY,
  });
  return products.map((p) => ({ slug: p.slug, name: p.name, image: firstImageUrl(p.images) }));
}

/**
 * Real products for the mega menu / mobile nav panel. Two layers:
 *  1. Category-level defaults (top few products per category).
 *  2. Subitem-level previews, one per variety, reusing the same `where`
 *     filters as the real listing pages, keyed by that subitem's href.
 */
export async function getMegaMenuPreview(prisma: PrismaService): Promise<MegaMenuPreview> {
  const preview: MegaMenuPreview = {};

  const products = await prisma.product.findMany({
    where: { AND: [{ isActive: true }, await visibleProductWhere(prisma)] },
    include: { images: { orderBy: { position: "asc" } } },
    orderBy: [{ isBestseller: "desc" }, { createdAt: "desc" }],
  });
  for (const product of products) {
    if (product.categoryType === "CUSTOM") continue; // custom categories have no built-in menu slug
    const slug = CATEGORY_TYPE_TO_TAXONOMY_SLUG[product.categoryType];
    if (!slug) continue;
    const bucket = (preview[slug] ??= []);
    if (bucket.length >= PREVIEW_COUNT_PER_CATEGORY) continue;
    bucket.push({ slug: product.slug, name: product.name, image: firstImageUrl(product.images) });
  }

  const varietyEntries: { href: string; where: Prisma.ProductWhereInput }[] = [
    ...Object.values(RUDRAKSHA_VARIETIES).map((v) => ({
      href: `/shop/rudraksha/${v.slug}`,
      where: v.where,
    })),
    ...Object.entries(CATEGORY_VARIETIES).flatMap(([categorySlug, group]) =>
      Object.values(group.varieties).map((v) => ({
        href: `/shop/${categorySlug}/${v.slug}`,
        where: v.where,
      }))
    ),
  ];

  const varietyResults = await Promise.all(
    varietyEntries.map(async (entry) => ({
      href: entry.href,
      items: await buildVarietyPreview(prisma, entry.where),
    }))
  );
  for (const { href, items } of varietyResults) {
    preview[href] = items;
  }

  return preview;
}
