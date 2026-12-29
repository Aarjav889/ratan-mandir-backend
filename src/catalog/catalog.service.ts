import { Injectable } from "@nestjs/common";
import type { CategoryType, Prisma } from "@prisma/client";
import { notFound } from "../common/zod";
import { firstImageUrl, nonBlankImages } from "../lib/format";
import { PrismaService } from "../prisma/prisma.service";
import { RatingsService, RatingSummary } from "./ratings.service";
import { getMegaMenuPreview, MegaMenuPreview } from "./mega-menu-preview";
import { CATEGORY_VARIETIES } from "../lib/categoryVarieties";
import { RUDRAKSHA_VARIETIES } from "../lib/rudrakshaVarieties";
import { PURPOSES } from "../lib/purposes";
import { categoryStatusMap, visibleProductWhere } from "./category-visibility";
import { CATEGORY_TYPE_TO_TAXONOMY_SLUG } from "./mega-menu-preview";

// Words that name a whole category. A query containing one of these returns
// only that category (so "rudraksha" no longer pulls in energy stones whose
// description happens to mention Rudraksha).
const CATEGORY_KEYWORDS: { type: CategoryType; words: string[] }[] = [
  { type: "RUDRAKSHA", words: ["rudraksha", "rudraksh", "mukhi"] },
  { type: "ENERGY_STONE", words: ["energy stone", "energy stones", "energy", "crystal", "crystals"] },
  { type: "KARUNGALI", words: ["karungali"] },
  { type: "VASTU", words: ["vastu", "vaastu"] },
  { type: "ZODIAC", words: ["zodiac", "rashi"] },
  { type: "SPIRITUAL_JEWELLERY", words: ["spiritual jewellery", "jewellery", "jewelry"] },
  { type: "GIFT_HAMPER", words: ["hamper", "gift"] },
];

/** Where-clause for a free-text query: category-aware, name-first. */
function textWhere(q: string): Prisma.ProductWhereInput {
  const lower = q.toLowerCase();
  const hit = CATEGORY_KEYWORDS.find((c) => c.words.some((w) => lower === w || lower === `${w}s`));
  if (hit) return { categoryType: hit.type };
  return {
    OR: [
      { name: { contains: q, mode: "insensitive" } },
      { description: { contains: q, mode: "insensitive" } },
    ],
  };
}

/**
 * Optionally narrow a listing to products mapped to ANY of the given "What you seek"
 * purposes. `seek` is one slug or a comma-separated list; unknown slugs are ignored.
 */
function withSeek(where: Prisma.ProductWhereInput, seek?: string): Prisma.ProductWhereInput {
  const known = new Set<string>(PURPOSES.map((p) => p.slug));
  const slugs = (seek ?? "").split(",").map((s) => s.trim()).filter((s) => known.has(s));
  return slugs.length ? { AND: [where, { seeks: { hasSome: slugs } }] } : where;
}

/** Same shape as the frontend's ProductCardData. */
export interface ProductCard {
  slug: string;
  name: string;
  basePrice: string;
  mrp: string | null;
  badge: string | null;
  images: { url: string; altText: string }[];
  productId: string;
  rating: number | null;
  reviewCount: number | null;
  variantCount: number;
  defaultVariant: { id: string; label: string; price: number } | null;
}

const CARD_INCLUDE = {
  images: { orderBy: { position: "asc" } },
  variants: { take: 1 },
  _count: { select: { variants: true } },
} satisfies Prisma.ProductInclude;

type CardProduct = Prisma.ProductGetPayload<{ include: typeof CARD_INCLUDE }>;

const CATEGORY_LABELS: Record<string, string> = {
  "energy-stones": "Energy Stones",
  "spiritual-jewellery": "Spiritual Jewellery",
  karungali: "Karungali",
  vastu: "Vastu",
  zodiac: "Zodiac",
  gifting: "Gifting",
};

@Injectable()
export class CatalogService {
  private megaMenuCache: { at: number; value: MegaMenuPreview } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly ratings: RatingsService
  ) {}

  private toCard(product: CardProduct, ratings: Record<string, RatingSummary>): ProductCard {
    const variant = product.variants[0];
    return {
      slug: product.slug,
      name: product.name,
      basePrice: String(product.basePrice),
      mrp: product.mrp ? String(product.mrp) : null,
      badge: product.badge,
      images: nonBlankImages(product.images).map((i) => ({ url: i.url, altText: i.altText })),
      productId: product.id,
      rating: ratings[product.id]?.rating ?? null,
      reviewCount: ratings[product.id]?.count ?? null,
      variantCount: product._count.variants,
      defaultVariant: variant
        ? { id: variant.id, label: variant.label, price: Number(variant.priceOverride ?? product.basePrice) }
        : null,
    };
  }

  private async cards(where: Prisma.ProductWhereInput, extra: { take?: number; orderBy?: Prisma.ProductOrderByWithRelationInput | Prisma.ProductOrderByWithRelationInput[] } = {}) {
    const products = await this.prisma.product.findMany({
      // AND (not spread): a spread would overwrite the caller's own categoryType filter,
      // making e.g. /shop/rudraksha list every category.
      where: { AND: [where, { isActive: true }, await visibleProductWhere(this.prisma)] },
      include: CARD_INCLUDE,
      orderBy: extra.orderBy ?? { createdAt: "desc" },
      take: extra.take,
    });
    const ratings = await this.ratings.getRatingsMap(products.map((p) => p.id));
    return products.map((p) => this.toCard(p, ratings));
  }

  private async stockedMukhis(): Promise<number[]> {
    const rows = await this.prisma.product.findMany({
      where: { AND: [{ categoryType: "RUDRAKSHA", mukhiNumber: { not: null }, isActive: true }, await visibleProductWhere(this.prisma)] },
      distinct: ["mukhiNumber"],
      select: { mukhiNumber: true },
    });
    return rows.map((r) => r.mukhiNumber).filter((n): n is number => n !== null);
  }

  /** Purposes mapped to at least one product in `where` (unfiltered), in canonical order. */
  private async availableSeeks(where: Prisma.ProductWhereInput): Promise<string[]> {
    const rows = await this.prisma.product.findMany({
      where: { AND: [where, { isActive: true }, await visibleProductWhere(this.prisma)] },
      select: { seeks: true },
    });
    const present = new Set(rows.flatMap((r) => r.seeks));
    return PURPOSES.map((p) => p.slug).filter((slug) => present.has(slug));
  }

  async home() {
    const [bestsellers, newArrivals, testimonials] = await Promise.all([
      this.cards({ isBestseller: true }, { take: 8 }),
      this.cards({}, { take: 8 }),
      // Only verified reviews are public; seed/sample reviews are isVerified: false and stay hidden.
      this.prisma.review.findMany({ where: { isVerified: true }, orderBy: { createdAt: "desc" }, take: 6 }),
    ]);
    return { bestsellers, newArrivals, testimonials };
  }

  async product(slug: string) {
    const product = await this.prisma.product.findFirst({
      where: { AND: [{ slug }, await visibleProductWhere(this.prisma)] },
      include: {
        images: { orderBy: { position: "asc" } },
        variants: true,
        reviews: { where: { isVerified: true }, orderBy: { createdAt: "desc" } },
      },
    });
    if (!product || !product.isActive) return null;

    const related = await this.cards(
      {
        id: { not: product.id },
        OR: [
          product.mukhiNumber ? { mukhiNumber: product.mukhiNumber } : undefined,
          product.categoryType === "CUSTOM" && product.customCategoryId
            ? { customCategoryId: product.customCategoryId }
            : { categoryType: product.categoryType },
        ].filter(Boolean) as Prisma.ProductWhereInput[],
      },
      { take: 4, orderBy: undefined }
    );
    return { product: { ...product, images: nonBlankImages(product.images) }, related };
  }

  async search(query: string) {
    const q = query.trim();
    if (!q) return { products: [] as ProductCard[] };
    const products = await this.cards(textWhere(q), { take: 24, orderBy: undefined });
    return { products };
  }

  async suggestions(query: string) {
    const q = query.trim();
    if (q.length < 2) return { results: [] };

    const products = await this.prisma.product.findMany({
      where: {
        AND: [{ isActive: true }, await visibleProductWhere(this.prisma), textWhere(q)],
      },
      include: { images: { orderBy: { position: "asc" } } },
      orderBy: [{ isBestseller: "desc" }, { createdAt: "desc" }],
      take: 6,
    });

    return {
      results: products.map((p) => ({
        slug: p.slug,
        name: p.name,
        image: firstImageUrl(p.images),
        price: p.basePrice.toString(),
      })),
    };
  }

  async rudraksha(seek?: string) {
    const base = { categoryType: "RUDRAKSHA" } as const;
    const [products, stockedMukhis, availableSeeks] = await Promise.all([
      this.cards(withSeek(base, seek)),
      this.stockedMukhis(),
      this.availableSeeks(base),
    ]);
    return { products, stockedMukhis, availableSeeks };
  }

  async mukhiPicker() {
    const [mukhiInfos, stockedMukhis] = await Promise.all([
      this.prisma.mukhiInfo.findMany({ orderBy: { mukhiNumber: "asc" } }),
      this.stockedMukhis(),
    ]);
    return { mukhiInfos, stockedMukhis };
  }

  async mukhi(mukhiNumber: number, seek?: string) {
    const base = { mukhiNumber, categoryType: "RUDRAKSHA" } as const;
    const [mukhiInfo, products, stockedMukhis, availableSeeks] = await Promise.all([
      this.prisma.mukhiInfo.findUnique({ where: { mukhiNumber } }),
      this.cards(withSeek(base, seek)),
      this.stockedMukhis(),
      this.availableSeeks(base),
    ]);
    return { mukhiInfo, products, stockedMukhis, availableSeeks };
  }

  /** Display metadata only — the Prisma `where` stays server-side. */
  private publicVariety(v: { slug: string; label: string; description: string }) {
    return { slug: v.slug, label: v.label, description: v.description };
  }

  async rudrakshaVariety(slug: string, seek?: string) {
    const variety = RUDRAKSHA_VARIETIES[slug];
    if (!variety) return null;
    return {
      variety: this.publicVariety(variety),
      siblings: Object.values(RUDRAKSHA_VARIETIES).map((v) => this.publicVariety(v)),
      products: await this.cards(withSeek(variety.where, seek)),
      availableSeeks: await this.availableSeeks(variety.where),
    };
  }

  async categoryVariety(category: string, varietySlug: string, seek?: string) {
    const group = CATEGORY_VARIETIES[category];
    const variety = group?.varieties[varietySlug];
    if (!group || !variety) return null;
    return {
      variety: this.publicVariety(variety),
      siblings: Object.values(group.varieties).map((v) => this.publicVariety(v)),
      products: await this.cards(withSeek(variety.where, seek)),
      availableSeeks: await this.availableSeeks(variety.where),
    };
  }

  /** "All products" page of a built-in category (what the category link opens); sub-categories only narrow it. */
  async categoryLanding(category: string, seek?: string) {
    const group = CATEGORY_VARIETIES[category];
    if (!group) return null;
    const where: Prisma.ProductWhereInput = { categoryType: group.categoryType };
    return {
      category: { slug: category, label: CATEGORY_LABELS[category] ?? category },
      siblings: Object.values(group.varieties).map((v) => this.publicVariety(v)),
      products: await this.cards(withSeek(where, seek)),
      availableSeeks: await this.availableSeeks(where),
    };
  }

  async seek(slug: string) {
    const purpose = PURPOSES.find((p) => p.slug === slug);
    if (!purpose) return null;
    return { purpose, products: await this.cards({ seeks: { has: slug } }) };
  }

  async sitemap() {
    const [products, customCategories, mukhiNumbers] = await Promise.all([
      this.prisma.product.findMany({ where: { AND: [{ isActive: true }, await visibleProductWhere(this.prisma)] }, select: { slug: true, updatedAt: true } }),
      this.prisma.customCategory.findMany({ where: { status: "LIVE" }, orderBy: { sortOrder: "asc" }, select: { slug: true, updatedAt: true, subCategories: { where: { status: "LIVE" }, orderBy: { sortOrder: "asc" }, select: { slug: true } } } }),
      // Only mukhi pages with real products — thin/empty pages hurt SEO.
      this.stockedMukhis(),
    ]);
    return {
      products,
      mukhiNumbers,
      customCategories: customCategories.map((c) => ({ slug: c.slug, updatedAt: c.updatedAt, subSlugs: c.subCategories.map((x) => x.slug) })),
      rudrakshaVarietySlugs: Object.values(RUDRAKSHA_VARIETIES).map((v) => v.slug),
      categoryVarieties: Object.entries(CATEGORY_VARIETIES).flatMap(([category, group]) =>
        Object.values(group.varieties).map((v) => ({ category, slug: v.slug }))
      ),
    };
  }

  /** Cached for 60s (replaces the old route's `revalidate = 60`). */
  async megaMenuPreview(): Promise<{ preview: MegaMenuPreview }> {
    const now = Date.now();
    if (!this.megaMenuCache || now - this.megaMenuCache.at > 60_000) {
      this.megaMenuCache = { at: now, value: await getMegaMenuPreview(this.prisma) };
    }
    return { preview: this.megaMenuCache.value };
  }

  /** Admin-controlled status per storefront category (built-in by taxonomy slug) plus live custom categories, for navigation. */
  async categoryStatuses() {
    const map = await categoryStatusMap(this.prisma);
    const statuses: Record<string, "LIVE" | "COMING_SOON" | "INACTIVE"> = {};
    for (const [type, slug] of Object.entries(CATEGORY_TYPE_TO_TAXONOMY_SLUG)) {
      if (type === "GEMSTONE") continue;
      statuses[slug] = map.get(type as CategoryType) ?? "LIVE";
    }
    const rows = await this.prisma.customCategory.findMany({
      where: { status: { not: "INACTIVE" } },
      orderBy: { sortOrder: "asc" },
      include: { subCategories: { where: { status: "LIVE" }, orderBy: { sortOrder: "asc" } } },
    });
    const custom = rows.map((c) => ({
      slug: c.slug,
      name: c.name,
      description: c.description,
      status: c.status,
      href: `/shop/${c.slug}`,
      subItems: c.subCategories.map((s) => ({ label: s.name, href: `/shop/${c.slug}/${s.slug}` })),
    }));
    return { statuses, custom };
  }

  /** Storefront page for an admin-created category; null (-> 404) unless it is LIVE and `sub` (if given) is a LIVE sub-category. */
  async customCategory(slug: string, sub?: string, seek?: string) {
    const category = await this.prisma.customCategory.findUnique({
      where: { slug },
      include: { subCategories: { where: { status: "LIVE" }, orderBy: { sortOrder: "asc" } } },
    });
    if (!category || category.status !== "LIVE") throw notFound("Category");
    const activeSub = sub ? category.subCategories.find((s) => s.slug === sub) : undefined;
    if (sub && !activeSub) throw notFound("Sub-category");
    const base: Prisma.ProductWhereInput = {
      customCategoryId: category.id,
      ...(activeSub && { subCategoryId: activeSub.id }),
    };
    const [products, availableSeeks] = await Promise.all([
      this.cards(withSeek(base, seek)),
      this.availableSeeks(base),
    ]);
    return {
      category: { slug: category.slug, name: category.name, description: category.description },
      subCategories: category.subCategories.map((s) => ({ slug: s.slug, label: s.name })),
      activeSub: activeSub?.slug ?? null,
      products,
      availableSeeks,
    };
  }
}
