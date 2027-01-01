import { HttpException, Injectable } from "@nestjs/common";
import type { OrderStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { InvoicesService } from "../invoices/invoices.service";
import { normalizeMobile } from "../lib/mobile";
import { OrderEmailService } from "../mail/order-email.service";
import { normalizeEmail } from "../otp/otp.service";

/**
 * Single place that changes an order's paid/cancelled state, so stock is
 * decremented exactly once (on PENDING -> paid) and restored exactly once
 * (paid -> CANCELLED), whichever path triggers it (checkout confirm, Razorpay
 * webhook, admin status change).
 */
@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly emails: OrderEmailService
  ) {}

  /** Moves an order to a new status, adjusting stock and issuing the invoice as needed. */
  async setStatus(orderId: string, next: OrderStatus, opts: { razorpayPaymentId?: string | null } = {}) {
    let justPaid = false;
    const order = await this.prisma.$transaction(async (tx) => {
      const current = await tx.order.findUnique({ where: { id: orderId }, include: { items: true } });
      if (!current) throw new HttpException({ error: "Order not found" }, 404);

      const wasPending = current.status === "PENDING";
      const wasCancelled = current.status === "CANCELLED";
      const stockHeld = !wasPending && !wasCancelled; // paid, shipped or delivered

      if (wasPending && next !== "PENDING" && next !== "CANCELLED") {
        // First time this order is paid: take the stock, refusing to oversell.
        for (const item of current.items) {
          if (!item.variantId) continue;
          const res = await tx.productVariant.updateMany({
            where: { id: item.variantId, stock: { gte: item.quantity } },
            data: { stock: { decrement: item.quantity } },
          });
          if (res.count === 0) {
            throw new HttpException(
              { error: "An item in this order just sold out. Please contact support for a refund." },
              409
            );
          }
        }
      } else if (stockHeld && (next === "CANCELLED" || next === "PENDING")) {
        for (const item of current.items) {
          if (!item.variantId) continue;
          await tx.productVariant.update({
            where: { id: item.variantId },
            data: { stock: { increment: item.quantity } },
          });
        }
      } else if (wasCancelled && next !== "CANCELLED" && next !== "PENDING") {
        // Re-opening a cancelled order: take the stock again.
        for (const item of current.items) {
          if (!item.variantId) continue;
          const res = await tx.productVariant.updateMany({
            where: { id: item.variantId, stock: { gte: item.quantity } },
            data: { stock: { decrement: item.quantity } },
          });
          if (res.count === 0) {
            throw new HttpException({ error: "Not enough stock to re-open this order." }, 409);
          }
        }
      }

      justPaid = wasPending && next !== "PENDING" && next !== "CANCELLED";

      return tx.order.update({
        where: { id: orderId },
        data: {
          status: next,
          ...(opts.razorpayPaymentId ? { razorpayPaymentId: opts.razorpayPaymentId } : {}),
        },
      });
    });

    if (order.status === "PAID" || order.status === "SHIPPED" || order.status === "DELIVERED") {
      await this.invoices.tryIssueForOrder(order.id);
    }
    // Not awaited: the buyer and the webhook shouldn't wait on the mail provider.
    if (justPaid) void this.emails.confirmation(order.id);
    void this.emails.shippingUpdate(order.id);
    return order;
  }

  /** Saves the payer's Razorpay phone / email on the order. Never fails the payment. */
  async recordPayerContact(orderId: string, contact: { contact?: unknown; email?: unknown } | null) {
    const paymentPhone = normalizeMobile(contact?.contact);
    let paymentEmail = normalizeEmail(contact?.email);
    // Razorpay's placeholder when the payer gave no email.
    if (paymentEmail === "void@razorpay.com") paymentEmail = null;
    if (!paymentPhone && !paymentEmail) return;
    try {
      await this.prisma.order.update({
        where: { id: orderId },
        data: { ...(paymentPhone ? { paymentPhone } : {}), ...(paymentEmail ? { paymentEmail } : {}) },
      });
    } catch (error) {
      console.error(`Could not save payer contact on order ${orderId}`, error);
    }
  }

  /**
   * Moves paid guest orders into an account that just proved (by one-time code)
   * it owns the number / email used to pay. The delivery phone is deliberately
   * not matched: it may belong to someone else.
   */
  async claimGuestOrders(customerId: string, by: { paymentPhone: string } | { paymentEmail: string }) {
    const orders = await this.prisma.order.findMany({
      where: {
        ...by,
        status: { not: "PENDING" },
        customerId: { not: customerId },
        // Guest records have no way to log in; real accounts are never touched.
        customer: { loginPhone: null, email: null, passwordHash: null },
      },
      select: { id: true, customerId: true, shippingAddressId: true },
    });
    if (orders.length === 0) return;
    const guestIds = orders.map((o) => o.customerId!);
    await this.prisma.$transaction([
      this.prisma.order.updateMany({ where: { id: { in: orders.map((o) => o.id) } }, data: { customerId } }),
      this.prisma.address.updateMany({
        where: { id: { in: orders.flatMap((o) => o.shippingAddressId ?? []) } },
        data: { customerId },
      }),
      // Drop the now-empty guest records so admin doesn't list the buyer twice.
      this.prisma.customer.deleteMany({
        where: { id: { in: guestIds }, orders: { none: {} }, addresses: { none: {} } },
      }),
    ]);
  }

  /** Payment confirmed. Safe to call repeatedly (webhook + browser confirm). */
  async markPaid(orderId: string, razorpayPaymentId?: string | null) {
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw new HttpException({ error: "Order not found" }, 404);
    if (order.status === "PENDING") return this.setStatus(orderId, "PAID", { razorpayPaymentId });
    if (order.status !== "CANCELLED") await this.invoices.tryIssueForOrder(orderId);
    return order;
  }
}
