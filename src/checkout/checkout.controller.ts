import { visibleProductWhere } from "../catalog/category-visibility";
import { Body, Controller, HttpCode, HttpException, Post, Req, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { RazorpayService } from "../payments/razorpay.service";
import { CouponsService, type CouponLine } from "../coupons/coupons.service";
import { parseOrThrow } from "../common/zod";
import { OrdersService } from "../orders/orders.service";
import { PincodeService } from "../pincode/pincode.service";
import { OptionalCustomerGuard, AuthedRequest } from "../auth/guards";
import { clientIp } from "../common/client-ip";
import { SIDDH_FEE } from "../lib/purposes";
import { normalizeMobile } from "../lib/mobile";

// Anyone can create a pending order as a guest, so cap it per IP (per server instance).
const GUEST_LIMIT = 10;
const GUEST_WINDOW_MS = 10 * 60_000;
const guestAttempts = new Map<string, number[]>();

function limitGuest(ip: string) {
  const now = Date.now();
  for (const [key, times] of guestAttempts) {
    if (now - times[times.length - 1] >= GUEST_WINDOW_MS) guestAttempts.delete(key);
  }
  const recent = (guestAttempts.get(ip) ?? []).filter((t) => now - t < GUEST_WINDOW_MS);
  if (recent.length >= GUEST_LIMIT) {
    throw new HttpException({ error: "Too many attempts. Please try again in a few minutes, or log in." }, 429);
  }
  guestAttempts.set(ip, [...recent, now]);
}

const confirmSchema = z.object({
  dbOrderId: z.string().min(1),
  razorpayPaymentId: z.string().optional(),
  razorpaySignature: z.string().optional(),
});

const checkoutSchema = z.object({
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        variantId: z.string().nullable(),
        quantity: z.number().int().positive(),
        // "Get Siddh product" (Pran Pratishtha) add-on: +SIDDH_FEE per unit, priced server-side.
        siddh: z.boolean().optional(),
        // Client-sent price is a display fallback only — the authoritative
        // price is always re-read from the database below.
        price: z.number().nonnegative(),
      })
    )
    .min(1, "Cart cannot be empty"),
  shippingAddress: z.object({
    name: z.string().min(1),
    // Optional; blank means none.
    email: z
      .string()
      .trim()
      .optional()
      .nullable()
      .transform((v) => (v ? v : null))
      .pipe(z.string().email("Enter a valid email address").nullable()),
    // Contact number for delivery; may belong to someone else, so it never touches loginPhone.
    phone: z.string().transform((v, ctx) => {
      const n = normalizeMobile(v);
      if (!n) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid 10-digit Indian mobile number" });
      return n as string;
    }),
    line1: z.string().min(1),
    line2: z.string().optional().default(""),
    city: z.string().min(1),
    state: z.string().min(1),
    pincode: z.string().min(4),
    // Optional buyer GSTIN (business buyers); blank is fine.
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .optional()
      .transform((v) => v || undefined)
      .refine(
        (v) => v === undefined || /^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$/.test(v),
        "Enter a valid 15-character GSTIN, or leave it blank"
      ),
  }),
  // Re-validated server-side — the client never asserts its own discount.
  couponCode: z.string().nullable().optional(),
});

@Controller("checkout")
@UseGuards(OptionalCustomerGuard)
export class CheckoutController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly razorpay: RazorpayService,
    private readonly coupons: CouponsService,
    private readonly orders: OrdersService,
    private readonly pincodes: PincodeService
  ) {}

  /**
   * Called by the storefront once payment succeeds. Marks the order PAID and
   * issues its tax invoice. The Razorpay webhook does the same (idempotent).
   */
  @Post("confirm")
  @HttpCode(200)
  async confirm(@Body() body: unknown, @Req() req: AuthedRequest) {
    const { dbOrderId, razorpayPaymentId, razorpaySignature } = parseOrThrow(confirmSchema, body, (e) => ({
      status: 400,
      body: { error: "Invalid payload", details: e.flatten() },
    }));
    const order = await this.prisma.order.findUnique({ where: { id: dbOrderId } });
    if (!order) throw new HttpException({ error: "Order not found" }, 404);

    const isMock =
      process.env.NODE_ENV !== "production" &&
      !process.env.RAZORPAY_KEY_SECRET &&
      (order.razorpayOrderId ?? "").startsWith("order_MOCK");
    if (isMock) {
      // Nothing to verify in demo mode, so an account's order still needs that account.
      const owner = order.customerId
        ? await this.prisma.customer.findUnique({ where: { id: order.customerId } })
        : null;
      const isGuestOrder = !owner || (!owner.loginPhone && !owner.email && !owner.passwordHash);
      if (!isGuestOrder && order.customerId !== req.customer?.customerId) {
        throw new HttpException({ error: "Order not found" }, 404);
      }
    } else {
      // The signature is the proof of payment, with or without a session.
      const ok =
        !!order.razorpayOrderId &&
        !!razorpayPaymentId &&
        !!razorpaySignature &&
        this.razorpay.verifyPaymentSignature({
          orderId: order.razorpayOrderId,
          paymentId: razorpayPaymentId,
          signature: razorpaySignature,
        });
      if (!ok) throw new HttpException({ error: "Payment could not be verified" }, 400);
    }
    // Saved before marking paid so it is there even if stock ran out.
    if (!isMock) {
      await this.orders.recordPayerContact(order.id, await this.razorpay.fetchPayerContact(razorpayPaymentId!));
    }
    // Marks paid, takes stock and issues the invoice; idempotent if the webhook got there first.
    await this.orders.markPaid(order.id, razorpayPaymentId ?? order.razorpayPaymentId);
    return { ok: true };
  }

  @Post()
  @HttpCode(200)
  async checkout(@Body() body: unknown, @Req() req: AuthedRequest) {
    if (!req.customer) limitGuest(clientIp(req) ?? "unknown");
    const { items, shippingAddress, couponCode } = parseOrThrow(checkoutSchema, body, (e) => ({
      status: 400,
      body: { error: "Invalid checkout payload", details: e.flatten() },
    }));

    try {
      const productIds = Array.from(new Set(items.map((item) => item.productId)));
      const products = await this.prisma.product.findMany({
        where: { id: { in: productIds }, isActive: true, ...(await visibleProductWhere(this.prisma)) },
        include: { variants: true },
      });

      let totalAmount = 0;
      const orderItemsData: {
        productId: string;
        variantId: string | null;
        quantity: number;
        priceAtPurchase: number;
        isFree?: boolean;
      }[] = [];
      const couponLines: CouponLine[] = [];

      for (const item of items) {
        const product = products.find((p) => p.id === item.productId);
        if (!product) {
          throw new HttpException({ error: `Product ${item.productId} not found` }, 400);
        }

        let unitPrice = Number(product.basePrice);
        if (item.variantId) {
          const variant = product.variants.find((v) => v.id === item.variantId);
          if (!variant) {
            throw new HttpException(
              { error: `Variant ${item.variantId} not found for product ${item.productId}` },
              400
            );
          }
          unitPrice = variant.priceOverride ? Number(variant.priceOverride) : unitPrice;
          if (variant.stock < item.quantity) {
            throw new HttpException(
              {
                error:
                  variant.stock === 0
                    ? `${product.name} (${variant.label}) is out of stock.`
                    : `Only ${variant.stock} left of ${product.name} (${variant.label}).`,
              },
              409
            );
          }
        }

        if (item.siddh) unitPrice += SIDDH_FEE;

        totalAmount += unitPrice * item.quantity;
        couponLines.push({
          productId: item.productId,
          variantId: item.variantId,
          categoryType: product.categoryType,
          unitPrice,
          qty: item.quantity,
        });
        orderItemsData.push({
          productId: item.productId,
          variantId: item.variantId,
          quantity: item.quantity,
          priceAtPurchase: unitPrice,
        });
      }

      let couponId: string | null = null;
      let discountAmount = 0;
      if (couponCode) {
        const couponResult = await this.coupons.evaluate(couponCode, couponLines);
        if (!couponResult.valid) {
          throw new HttpException({ error: couponResult.message }, 400);
        }
        couponId = couponResult.couponId ?? null;
        discountAmount = couponResult.discountAmount;
        if (couponResult.freeItem) {
          // Free gift: a ₹0 line. Make sure it's still in stock after the paid lines.
          const gift = couponResult.freeItem;
          const alreadyOrdered = orderItemsData
            .filter((o) => o.variantId === gift.variantId)
            .reduce((s, o) => s + o.quantity, 0);
          const variant = await this.prisma.productVariant.findUnique({ where: { id: gift.variantId } });
          if (!variant || variant.stock < alreadyOrdered + 1) {
            throw new HttpException({ error: "The free gift for this offer just went out of stock." }, 409);
          }
          orderItemsData.push({
            productId: gift.productId,
            variantId: gift.variantId,
            quantity: 1,
            priceAtPurchase: 0,
            isFree: true,
          });
        }
      }
      const finalAmount = totalAmount - discountAmount;

      // City and state come from the pincode directory so the address can't be spoofed.
      const place = await this.pincodes.lookup(shippingAddress.pincode);
      if (!place) throw new HttpException({ error: "Please enter a valid Indian pincode." }, 400);

      // A logged-in buyer's account comes from the session, not the form. A guest gets a
      // fresh record with no login details, so no existing account is ever changed.
      const contact = { name: shippingAddress.name, phone: shippingAddress.phone };
      const customer = req.customer
        ? await this.prisma.customer.update({ where: { id: req.customer.customerId }, data: contact })
        : await this.prisma.customer.create({ data: contact });

      const address = await this.prisma.address.create({
        data: {
          customerId: customer.id,
          line1: shippingAddress.line1,
          line2: shippingAddress.line2 || null,
          city: place.city,
          state: place.state,
          pincode: shippingAddress.pincode,
          phone: shippingAddress.phone,
        },
      });

      const order = await this.prisma.order.create({
        data: {
          customerId: customer.id,
          shippingAddressId: address.id,
          status: "PENDING",
          totalAmount: finalAmount,
          couponId,
          discountAmount: couponId ? discountAmount : null,
          buyerGstin: shippingAddress.gstin ?? null,
          contactEmail: shippingAddress.email,
          items: { create: orderItemsData },
        },
      });

      // Razorpay expects amounts in the smallest currency unit (paise).
      const razorpayOrder = await this.razorpay.createOrder({
        amountInPaise: Math.round(finalAmount * 100),
        receipt: order.id,
        notes: { orderId: order.id, ...(shippingAddress.email ? { customerEmail: shippingAddress.email } : {}) },
      });

      await this.prisma.order.update({ where: { id: order.id }, data: { razorpayOrderId: razorpayOrder.id } });

      return {
        dbOrderId: order.id,
        orderNumber: order.orderNumber,
        razorpayOrderId: razorpayOrder.id,
        amount: razorpayOrder.amount,
        currency: razorpayOrder.currency,
        isMock: razorpayOrder.isMock,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      console.error("Checkout error", error);
      throw new HttpException({ error: "Checkout failed. Please try again." }, 500);
    }
  }
}
