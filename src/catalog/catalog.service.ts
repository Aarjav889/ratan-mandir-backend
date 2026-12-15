import { Injectable } from "@nestjs/common";
import type { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { RatingsService, RatingSummary } from "./ratings.service";
import { getMegaMenuPreview, MegaMenuPreview } from "./mega-menu-preview";
import { CATEGORY_VARIETIES } from "../lib/categoryVarieties";
import { RUDRAKSHA_VARIETIES } from "../lib/rudrakshaVarieties";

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
  images: { orderBy: { position: "asc" }, take: 1 },
  variants: { take: 1 },
  _count: { select: { variants: true } },
} satisfies Prisma.ProductInclude;

type CardProduct = Prisma.ProductGetPayload<{ include: typeof CARD_INCLUDE }>;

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
      images: product.images.map((i) => ({ url: i.url, altText: i.altText })),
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
      where: { ...where, isActive: true, categoryType: { not: "GEMSTONE" } },
      include: CARD_INCLUDE,
      orderBy: extra.orderBy ?? { createdAt: "desc" },
      take: extra.take,
    });
    const ratings = await this.ratings.getRatingsMap(products.map((p) => p.id));
    return products.map((p) => this.toCard(p, ratings));
  }

  private async stockedMukhis(): Promise<number[]> {
    const rows = await this.prisma.product.findMany({
      where: { categoryType: "RUDRAKSHA", mukhiNumber: { not: null }, isActive: true },
      distinct: ["mukhiNumber"],
      select: { mukhiNumber: true },
    });
    return rows.map((r) => r.mukhiNumber).filter((n): n is number => n !== null);
  }

  async home() {
    const [bestsellers, newArrivals, testimonials] = await Promise.all([
      this.cards({ isBestseller: true }, { take: 8 }),
      this.cards({}, { take: 8 }),
      this.prisma.review.findMany({ orderBy: { createdAt: "desc" }, take: 6 }),
    ]);
    return { bestsellers, newArrivals, testimonials };
  }

  async product(slug: string) {
    const product = await this.prisma.product.findUnique({
      where: { slug },
      include: {
        images: { orderBy: { position: "asc" } },
        variants: true,
        reviews: { orderBy: { createdAt: "desc" } },
      },
    });
    if (!product || !product.isActive || product.categoryType === "GEMSTONE") return null;

    const related = await this.cards(
      {
        id: { not: product.id },
        OR: [
          product.mukhiNumber ? { mukhiNumber: product.mukhiNumber } : undefined,
          { categoryType: product.categoryType },
        ].filter(Boolean) as Prisma.ProductWhereInput[],
      },
      { take: 4, orderBy: undefined }
    );
    return { product, related };
  }

  async search(query: string) {
    const q = query.trim();
    if (!q) return { products: [] as ProductCard[] };
    const products = await this.cards(
      {
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { description: { contains: q, mode: "insensitive" } },
        ],
      },
      { take: 24, orderBy: undefined }
    );
    return { products };
  }

  async suggestions(query: string) {
    const q = query.trim();
    if (q.length < 2) return { results: [] };

    const products = await this.prisma.product.findMany({
      where: {
        isActive: true,
        categoryType: { not: "GEMSTONE" },
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { description: { contains: q, mode: "insensitive" } },
        ],
      },
      include: { images: { orderBy: { position: "asc" }, take: 1 } },
      orderBy: [{ isBestseller: "desc" }, { createdAt: "desc" }],
      take: 6,
    });

    return {
      results: products.map((p) => ({
        slug: p.slug,
        name: p.name,
        image: p.images[0]?.url ?? null,
        price: p.basePrice.toString(),
      })),
    };
  }

  async rudraksha() {
    const [products, stockedMukhis] = await Promise.all([
      this.cards({ categoryType: "RUDRAKSHA" }),
      this.stockedMukhis(),
    ]);
    return { products, stockedMukhis };
  }

  async mukhiPicker() {
    const [mukhiInfos, stockedMukhis] = await Promise.all([
      this.prisma.mukhiInfo.findMany({ orderBy: { mukhiNumber: "asc" } }),
      this.stockedMukhis(),
    ]);
    return { mukhiInfos, stockedMukhis };
  }

  async mukhi(mukhiNumber: number) {
    const [mukhiInfo, products, stockedMukhis] = await Promise.all([
      this.prisma.mukhiInfo.findUnique({ where: { mukhiNumber } }),
      this.cards({ mukhiNumber, categoryType: "RUDRAKSHA" }),
      this.stockedMukhis(),
    ]);
    return { mukhiInfo, products, stockedMukhis };
  }

  /** Display metadata only — the Prisma `where` stays server-side. */
  private publicVariety(v: { slug: string; label: string; description: string }) {
    return { slug: v.slug, label: v.label, description: v.description };
  }

  async rudrakshaVariety(slug: string) {
    const variety = RUDRAKSHA_VARIETIES[slug];
    if (!variety) return null;
    return {
      variety: this.publicVariety(variety),
      siblings: Object.values(RUDRAKSHA_VARIETIES).map((v) => this.publicVariety(v)),
      products: await this.cards(variety.where),
    };
  }

  async categoryVariety(category: string, varietySlug: string) {
    const group = CATEGORY_VARIETIES[category];
    const variety = group?.varieties[varietySlug];
    if (!group || !variety) return null;
    return {
      variety: this.publicVariety(variety),
      siblings: Object.values(group.varieties).map((v) => this.publicVariety(v)),
      products: await this.cards(variety.where),
    };
  }

  async sitemap() {
    const [products, mukhiNumbers] = await Promise.all([
      this.prisma.product.findMany({ where: { isActive: true, categoryType: { not: "GEMSTONE" } }, select: { slug: true, updatedAt: true } }),
      // Only mukhi pages with real products — thin/empty pages hurt SEO.
      this.stockedMukhis(),
    ]);
    return {
      products,
      mukhiNumbers,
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
}
