import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { formatInr } from "../lib/format";

export interface CouponValidationResult {
  valid: boolean;
  message?: string;
  couponId?: string;
  code?: string;
  discountPercent?: number;
  discountAmount?: number;
}

/**
 * Single source of truth for coupon validation — used by the client-preview
 * endpoint (/api/coupons/validate) and by checkout itself (which re-validates
 * server-side rather than trusting a client-supplied discount).
 */
@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  async validate(rawCode: string, subtotal: number): Promise<CouponValidationResult> {
    const code = rawCode.trim().toUpperCase();
    if (!code) return { valid: false, message: "Please enter a coupon code." };

    const coupon = await this.prisma.coupon.findUnique({ where: { code } });

    if (!coupon || !coupon.isActive) {
      return { valid: false, message: "Invalid or expired coupon code." };
    }
    if (coupon.expiresAt && coupon.expiresAt < new Date()) {
      return { valid: false, message: "This coupon has expired." };
    }
    if (coupon.minOrderValue && subtotal < Number(coupon.minOrderValue)) {
      return {
        valid: false,
        message: `This coupon requires a minimum order of ${formatInr(coupon.minOrderValue.toString())}.`,
      };
    }

    const discountAmount = Math.round(subtotal * (coupon.discountPercent / 100));

    return {
      valid: true,
      couponId: coupon.id,
      code: coupon.code,
      discountPercent: coupon.discountPercent,
      discountAmount,
    };
  }
}
