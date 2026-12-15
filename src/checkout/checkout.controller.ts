import { Body, Controller, HttpCode, HttpException, Post } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { RazorpayService } from "../payments/razorpay.service";
import { CouponsService } from "../coupons/coupons.service";
import { parseOrThrow } from "../common/zod";
import { InvoicesService } from "../invoices/invoices.service";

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
        // Client-sent price is a display fallback only — the authoritative
        // price is always re-read from the database below.
        price: z.number().nonnegative(),
      })
    )
    .min(1, "Cart cannot be empty"),
  shippingAddress: z.object({
    name: z.string().min(1),
    email: z.string().email(),
    phone: z.string().min(6),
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
export class CheckoutController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly razorpay: RazorpayService,
    private readonly coupons: CouponsService,
    private readonly invoices: InvoicesService
  ) {}

  /**
   * Called by the storefront once payment succeeds. Marks the order PAID and
   * issues its tax invoice. The Razorpay webhook does the same (idempotent).
   */
  @Post("confirm")
  @HttpCode(200)
  async confirm(@Body() body: unknown) {
    const { dbOrderId, razorpayPaymentId, razorpaySignature } = parseOrThrow(confirmSchema, body, (e) => ({
      status: 400,
      body: { error: "Invalid payload", details: e.flatten() },
    }));
    const order = await this.prisma.order.findUnique({ where: { id: dbOrderId } });
    if (!order) throw new HttpException({ error: "Order not found" }, 404);

    if (order.status === "PENDING") {
      const isMock = !process.env.RAZORPAY_KEY_SECRET && (order.razorpayOrderId ?? "").startsWith("order_MOCK");
      if (!isMock) {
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
      await this.prisma.order.update({
        where: { id: order.id },
        data: { status: "PAID", razorpayPaymentId: razorpayPaymentId ?? order.razorpayPaymentId },
      });
    }
    if (order.status !== "CANCELLED") await this.invoices.tryIssueForOrder(order.id);
    return { ok: true };
  }

  @Post()
  @HttpCode(200)
  async checkout(@Body() body: unknown) {
    const { items, shippingAddress, couponCode } = parseOrThrow(checkoutSchema, body, (e) => ({
      status: 400,
      body: { error: "Invalid checkout payload", details: e.flatten() },
    }));

    try {
      const productIds = Array.from(new Set(items.map((item) => item.productId)));
      const products = await this.prisma.product.findMany({
        where: { id: { in: productIds }, isActive: true },
        include: { variants: true },
      });

      let totalAmount = 0;
      const orderItemsData: {
        productId: string;
        variantId: string | null;
        quantity: number;
        priceAtPurchase: number;
      }[] = [];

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
        }

        totalAmount += unitPrice * item.quantity;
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
        const couponResult = await this.coupons.validate(couponCode, totalAmount);
        if (!couponResult.valid) {
          throw new HttpException({ error: couponResult.message }, 400);
        }
        couponId = couponResult.couponId ?? null;
        discountAmount = couponResult.discountAmount ?? 0;
      }
      const finalAmount = totalAmount - discountAmount;

      // Guest-friendly customer record: find-or-create by email.
      const customer = await this.prisma.customer.upsert({
        where: { email: shippingAddress.email },
        update: { name: shippingAddress.name, phone: shippingAddress.phone },
        create: { name: shippingAddress.name, email: shippingAddress.email, phone: shippingAddress.phone },
      });

      const address = await this.prisma.address.create({
        data: {
          customerId: customer.id,
          line1: shippingAddress.line1,
          line2: shippingAddress.line2 || null,
          city: shippingAddress.city,
          state: shippingAddress.state,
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
          items: { create: orderItemsData },
        },
      });

      // Razorpay expects amounts in the smallest currency unit (paise).
      const razorpayOrder = await this.razorpay.createOrder({
        amountInPaise: Math.round(finalAmount * 100),
        receipt: order.id,
        notes: { orderId: order.id, customerEmail: shippingAddress.email },
      });

      await this.prisma.order.update({ where: { id: order.id }, data: { razorpayOrderId: razorpayOrder.id } });

      return {
        dbOrderId: order.id,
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
