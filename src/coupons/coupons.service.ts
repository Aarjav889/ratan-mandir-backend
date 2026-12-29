import { unavailableCategoryTypes } from "../catalog/category-visibility";
import { SIDDH_FEE } from "../lib/purposes";
import { Injectable } from "@nestjs/common";
import type { CategoryType, Coupon, CouponType } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { formatInr } from "../lib/format";

/** One cart line with a server-trusted price. */
export interface CouponLine {
  productId: string;
  variantId: string | null;
  categoryType: CategoryType;
  unitPrice: number;
  qty: number;
}

export interface FreeItem {
  productId: string;
  variantId: string;
  name: string;
  variantLabel: string;
  image: string | null;
}

export interface CouponResult {
  valid: boolean;
  message?: string;
  couponId?: string;
  code?: string;
  type?: CouponType;
  /** Short human text, e.g. "Buy 2 get 1 free". */
  label?: string;
  discountAmount: number;
  freeItem?: FreeItem;
}

const fail = (message: string): CouponResult => ({ valid: false, message, discountAmount: 0 });

/** Plain-language summary of what a coupon does (shown to shoppers and admins). */
export function describeCoupon(c: Pick<Coupon, "type" | "discountPercent" | "discountFlat" | "buyQty" | "getQty" | "minItems">): string {
  switch (c.type) {
    case "PERCENT":
      return `${c.discountPercent}% off`;
    case "FLAT":
      return `${formatInr(String(c.discountFlat ?? 0))} off`;
    case "BUY_X_GET_Y":
      return `Buy ${c.buyQty} get ${c.getQty} free`;
    case "FREE_GIFT":
      return `Free gift with ${c.minItems}+ items`;
  }
}

/**
 * Single source of truth for coupons: the preview endpoint (/api/coupons/validate)
 * and checkout both call evaluate() with server-priced lines, so a client can
 * never assert its own discount.
 */
@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Prices a client-supplied cart from the database, then evaluates the coupon. */
  async evaluateForCart(
    rawCode: string,
    items: { productId: string; variantId: string | null; quantity: number; siddh?: boolean }[]
  ): Promise<CouponResult> {
    const products = await this.prisma.product.findMany({
      where: { id: { in: [...new Set(items.map((i) => i.productId))] }, isActive: true, categoryType: { notIn: await unavailableCategoryTypes(this.prisma) } },
      include: { variants: true },
    });
    const lines: CouponLine[] = [];
    for (const item of items) {
      const product = products.find((p) => p.id === item.productId);
      if (!product) continue;
      let unitPrice = Number(product.basePrice);
      if (item.variantId) {
        const variant = product.variants.find((v) => v.id === item.variantId);
        if (!variant) continue;
        if (variant.priceOverride) unitPrice = Number(variant.priceOverride);
      }
      if (item.siddh) unitPrice += SIDDH_FEE;
      lines.push({
        productId: product.id,
        variantId: item.variantId,
        categoryType: product.categoryType,
        unitPrice,
        qty: item.quantity,
      });
    }
    return this.evaluate(rawCode, lines);
  }

  async evaluate(rawCode: string, lines: CouponLine[]): Promise<CouponResult> {
    const code = rawCode.trim().toUpperCase();
    if (!code) return fail("Please enter a coupon code.");

    const coupon = await this.prisma.coupon.findUnique({
      where: { code },
      include: {
        giftVariant: { include: { product: { include: { images: { orderBy: { position: "asc" }, take: 1 } } } } },
      },
    });
    if (!coupon || !coupon.isActive) return fail("Invalid or expired coupon code.");
    if (coupon.expiresAt && coupon.expiresAt < new Date()) return fail("This coupon has expired.");

    const cartTotal = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0);
    if (coupon.minOrderValue && cartTotal < Number(coupon.minOrderValue)) {
      return fail(`This coupon requires a minimum order of ${formatInr(coupon.minOrderValue.toString())}.`);
    }

    // Eligible lines: empty scope = everything, else product OR category match.
    const scoped = coupon.productIds.length > 0 || coupon.categories.length > 0;
    const eligible = scoped
      ? lines.filter((l) => coupon.productIds.includes(l.productId) || coupon.categories.includes(l.categoryType))
      : lines;
    const eligibleTotal = eligible.reduce((s, l) => s + l.unitPrice * l.qty, 0);
    const eligibleUnits = eligible.reduce((s, l) => s + l.qty, 0);
    if (eligibleUnits === 0) return fail("This coupon doesn't apply to the items in your cart.");

    const base = { valid: true, couponId: coupon.id, code: coupon.code, type: coupon.type, label: describeCoupon(coupon) };

    switch (coupon.type) {
      case "PERCENT":
        return { ...base, discountAmount: Math.round(eligibleTotal * (coupon.discountPercent / 100)) };

      case "FLAT":
        return { ...base, discountAmount: Math.min(Math.round(Number(coupon.discountFlat ?? 0)), Math.round(eligibleTotal)) };

      case "BUY_X_GET_Y": {
        const buy = coupon.buyQty ?? 0;
        const get = coupon.getQty ?? 0;
        if (buy < 1 || get < 1) return fail("This coupon is not set up correctly.");
        const group = buy + get;
        if (eligibleUnits < group) {
          const need = group - eligibleUnits;
          return fail(`Add ${need} more eligible item${need > 1 ? "s" : ""} to unlock "${base.label}".`);
        }
        // The cheapest units are the free ones.
        const prices = eligible.flatMap((l) => Array<number>(l.qty).fill(l.unitPrice)).sort((a, b) => a - b);
        const freeUnits = Math.floor(eligibleUnits / group) * get;
        const discountAmount = Math.round(prices.slice(0, freeUnits).reduce((a, b) => a + b, 0));
        return { ...base, discountAmount };
      }

      case "FREE_GIFT": {
        const need = coupon.minItems ?? 0;
        const gift = coupon.giftVariant;
        if (need < 1 || !gift) return fail("This coupon is not set up correctly.");
        if (eligibleUnits < need) {
          const more = need - eligibleUnits;
          return fail(`Add ${more} more eligible item${more > 1 ? "s" : ""} to get a free ${gift.product.name}.`);
        }
        if (!gift.product.isActive || gift.stock < 1) return fail("The free gift for this offer is currently unavailable.");
        return {
          ...base,
          label: `Free ${gift.product.name}`,
          discountAmount: 0,
          freeItem: {
            productId: gift.productId,
            variantId: gift.id,
            name: gift.product.name,
            variantLabel: gift.label,
            image: gift.product.images[0]?.url ?? null,
          },
        };
      }
    }
  }
}
