import { Body, Controller, Get, HttpCode, HttpException, Param, Patch, Post, Res, UseGuards } from "@nestjs/common";
import type { Response } from "express";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { CouponsService } from "./coupons.service";

const validateSchema = z.object({ code: z.string().min(1), subtotal: z.number().nonnegative() });

const createSchema = z.object({
  code: z
    .string()
    .min(3)
    .max(30)
    .regex(/^[A-Za-z0-9-]+$/, "Code may only contain letters, numbers and hyphens"),
  description: z.string().optional(),
  discountPercent: z.number().int().min(1).max(100),
  minOrderValue: z.number().positive().nullable().optional(),
  isActive: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

const updateSchema = z.object({
  // Code is intentionally not editable — changing it after it's been shared
  // would silently break it for anyone holding the old code.
  description: z.string().nullable().optional(),
  discountPercent: z.number().int().min(1).max(100).optional(),
  minOrderValue: z.number().positive().nullable().optional(),
  isActive: z.boolean().optional(),
  expiresAt: z.string().datetime().nullable().optional(),
});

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
      body: { valid: false, message: "Invalid request." },
    }));
    const result = await this.coupons.validate(data.code, data.subtotal);
    res.status(result.valid ? 200 : 400);
    return result;
  }

  @Get("admin/coupons")
  @UseGuards(AdminGuard)
  async list() {
    return { coupons: await this.prisma.coupon.findMany({ orderBy: { createdAt: "desc" } }) };
  }

  @Post("admin/coupons")
  @UseGuards(AdminGuard)
  async create(@Body() body: unknown) {
    const { code, description, discountPercent, minOrderValue, isActive, expiresAt } = parseOrThrow(
      createSchema,
      body,
      invalidCoupon
    );
    const normalizedCode = code.trim().toUpperCase();

    const duplicate = await this.prisma.coupon.findUnique({ where: { code: normalizedCode } });
    if (duplicate) throw new HttpException({ error: "A coupon with this code already exists." }, 409);

    const coupon = await this.prisma.coupon.create({
      data: {
        code: normalizedCode,
        description: description?.trim() || null,
        discountPercent,
        minOrderValue: minOrderValue ?? null,
        isActive: isActive ?? true,
        expiresAt: expiresAt ? new Date(expiresAt) : null,
      },
    });
    return { coupon };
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
    const data = parseOrThrow(updateSchema, body, invalidCoupon);

    const existing = await this.prisma.coupon.findUnique({ where: { id } });
    if (!existing) throw notFound("Coupon");

    const { expiresAt, ...rest } = data;
    const coupon = await this.prisma.coupon.update({
      where: { id },
      data: {
        ...rest,
        ...(expiresAt !== undefined && { expiresAt: expiresAt ? new Date(expiresAt) : null }),
      },
    });
    return { coupon };
  }
}
