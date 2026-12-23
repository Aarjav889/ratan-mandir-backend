import { Body, Controller, Get, HttpCode, HttpException, Param, Patch, Post, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { CouponsService } from "./coupons.service";

const validateSchema = z.object({
  code: z.string().min(1),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        variantId: z.string().nullable(),
        quantity: z.number().int().positive(),
        siddh: z.boolean().optional(),
      })
    )
    .default([]),
});

const CATEGORIES = [
  "RUDRAKSHA",
  "ENERGY_STONE",
  "SPIRITUAL_JEWELLERY",
  "KARUNGALI",
  "VASTU",
  "ZODIAC",
  "GIFT_HAMPER",
] as const;

// Offer fields shared by create and update. Cross-field rules are in checkOffer().
const offerFields = {
  description: z.string().nullable().optional(),
  type: z.enum(["PERCENT", "FLAT", "BUY_X_GET_Y", "FREE_GIFT"]),
  discountPercent: z.number().int().min(0).max(100).optional(),
  discountFlat: z.number().positive().nullable().optional(),
  productIds: z.array(z.string().min(1)).optional(),
  categories: z.array(z.enum(CATEGORIES)).optional(),
  buyQty: z.number().int().min(1).nullable().optional(),
  getQty: z.number().int().min(1).nullable().optional(),
  minItems: z.number().int().min(1).nullable().optional(),
  giftVariantId: z.string().nullable().optional(),
  minOrderValue: z.number().positive().nullable().optional(),
  isActive: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
};

/** Each offer type needs its own fields; returns an error message or null. */
function checkOffer(o: {
  type: string;
  discountPercent?: number;
  discountFlat?: number | null;
  buyQty?: number | null;
  getQty?: number | null;
  minItems?: number | null;
  giftVariantId?: string | null;
}): string | null {
  if (o.type === "PERCENT" && !(o.discountPercent && o.discountPercent >= 1)) return "Enter a discount percentage (1-100).";
  if (o.type === "FLAT" && !o.discountFlat) return "Enter the flat discount amount in rupees.";
  if (o.type === "BUY_X_GET_Y" && !(o.buyQty && o.getQty)) return "Enter how many to buy and how many are free.";
  if (o.type === "FREE_GIFT" && !(o.minItems && o.giftVariantId)) return "Enter how many items trigger the gift and choose the free product.";
  return null;
}

const createSchema = z.object({
  code: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9-]+$/, "Code may only contain letters, numbers and hyphens"),
  ...offerFields,
});

// Code is intentionally not editable: changing it after it's been shared would
// silently break it for anyone holding the old code.
// `type` is optional on update so quick toggles (e.g. just { isActive }) still work.
const updateSchema = z.object({ ...offerFields, type: offerFields.type.optional() });

const invalidCoupon = (e: z.ZodError) => ({
  status: 400,
  body: { error: "Invalid coupon details", details: e.flatten() },
});

@Controller()
export class CouponsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly coupons: CouponsService
  ) {}

  @Post("coupons/validate")
  @HttpCode(200)
  async validate(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const data = parseOrThrow(validateSchema, body, () => ({
      status: 400,
      body: { valid: false, message: "Invalid request.", discountAmount: 0 },
    }));
    const result = await this.coupons.evaluateForCart(data.code, data.items);
    res.status(result.valid ? 200 : 400);
    return result;
  }

  @Get("admin/coupons")
  @UseGuards(AdminGuard)
  async list() {
    const [coupons, usage] = await Promise.all([
      this.prisma.coupon.findMany({ orderBy: { createdAt: "desc" } }),
      this.prisma.order.groupBy({
        by: ["couponId"],
        where: { couponId: { not: null }, status: { in: ["PAID", "SHIPPED", "DELIVERED"] } },
        _count: { _all: true },
        _sum: { discountAmount: true, totalAmount: true },
      }),
    ]);
    return {
      coupons: coupons.map((c) => {
        const u = usage.find((x) => x.couponId === c.id);
        return {
          ...c,
          usedCount: u?._count._all ?? 0,
          discountGiven: Number(u?._sum.discountAmount?.toString() ?? 0),
          salesWithCoupon: Number(u?._sum.totalAmount?.toString() ?? 0),
        };
      }),
    };
  }

  @Post("admin/coupons")
  @UseGuards(AdminGuard)
  async create(@Body() body: unknown) {
    const { code, expiresAt, ...offer } = parseOrThrow(createSchema, body, invalidCoupon);
    const problem = checkOffer(offer);
    if (problem) throw new HttpException({ error: problem }, 400);
    const normalizedCode = code.trim().toUpperCase();

    const duplicate = await this.prisma.coupon.findUnique({ where: { code: normalizedCode } });
    if (duplicate) throw new HttpException({ error: "A coupon with this code already exists." }, 409);

    const coupon = await this.prisma.coupon.create({
      data: {
        code: normalizedCode,
        ...this.offerData(offer),
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      },
    });
    return { coupon };
  }

  /** Normalises offer input: fields that don't belong to the chosen type are cleared. */
  private offerData(o: z.infer<typeof updateSchema> & { type: NonNullable<z.infer<typeof updateSchema>["type"]> }) {
    const t = o.type;
    return {
      type: t,
      description: o.description?.trim() || null,
      discountPercent: t === "PERCENT" ? o.discountPercent ?? 0 : 0,
      discountFlat: t === "FLAT" ? o.discountFlat ?? null : null,
      productIds: o.productIds ?? [],
      categories: o.categories ?? [],
      buyQty: t === "BUY_X_GET_Y" ? o.buyQty ?? null : null,
      getQty: t === "BUY_X_GET_Y" ? o.getQty ?? null : null,
      minItems: t === "FREE_GIFT" ? o.minItems ?? null : null,
      giftVariantId: t === "FREE_GIFT" ? o.giftVariantId ?? null : null,
      minOrderValue: o.minOrderValue ?? null,
      isActive: o.isActive ?? true,
    };
  }

  @Get("admin/coupons/:id")
  @UseGuards(AdminGuard)
  async get(@Param("id") id: string) {
    const coupon = await this.prisma.coupon.findUnique({ where: { id } });
    if (!coupon) throw notFound("Coupon");
    return { coupon };
  }

  // Coupons are never deleted once created — past Orders may reference one.
  // Deactivate instead (PATCH isActive: false).
  @Patch("admin/coupons/:id")
  @UseGuards(AdminGuard)
  async update(@Param("id") id: string, @Body() body: unknown) {
    const { expiresAt, ...offer } = parseOrThrow(updateSchema, body, invalidCoupon);
    const existing = await this.prisma.coupon.findUnique({ where: { id } });
    if (!existing) throw notFound("Coupon");

    // Quick edit without a full offer (e.g. the Active toggle).
    if (!offer.type) {
      const coupon = await this.prisma.coupon.update({
        where: { id },
        data: {
          ...(offer.isActive !== undefined && { isActive: offer.isActive }),
          ...(offer.description !== undefined && { description: offer.description?.trim() || null }),
          ...(offer.minOrderValue !== undefined && { minOrderValue: offer.minOrderValue }),
          ...(expiresAt !== undefined && { expiresAt: expiresAt ? new Date(expiresAt) : null }),
        },
      });
      return { coupon };
    }
    const full = { ...offer, type: offer.type };
    const problem = checkOffer(full);
    if (problem) throw new HttpException({ error: problem }, 400);

    const coupon = await this.prisma.coupon.update({
      where: { id },
      data: {
        ...this.offerData(full),
        ...(expiresAt !== undefined && { expiresAt: expiresAt ? new Date(expiresAt) : null }),
      },
    });
    return { coupon };
  }
}
