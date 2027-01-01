import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { orderEmail, type ShippingStage } from "./order-email-content";

/** SiteSetting row written by the admin Settings page. */
const SETTINGS_KEY = "adminSettings";

/** Which shipping email an order's current state calls for, if any. */
export function shippingStage(order: { status: string; shippingStatus: string | null }): ShippingStage | null {
  if (order.status === "PENDING" || order.status === "CANCELLED") return null;
  if (order.status === "DELIVERED" || order.shippingStatus === "DELIVERED") return "delivered";
  if (order.shippingStatus === "OUT_FOR_DELIVERY") return "out_for_delivery";
  if (order.shippingStatus === "DELIVERY_FAILED") return "delivery_failed";
  if (order.shippingStatus === "IN_TRANSIT" || (!order.shippingStatus && order.status === "SHIPPED")) return "shipped";
  return null; // waiting for pickup, or returning
}

const include = { customer: true, shippingAddress: true, items: { include: { product: true, variant: true } } } as const;

/**
 * Order emails through Sender. Each kind goes out at most once per order, and a
 * mail problem never fails the payment or status update that triggered it.
 */
@Injectable()
export class OrderEmailService {
  constructor(private readonly prisma: PrismaService) {}

  private async deliver(to: string, mail: { subject: string; text: string; html: string }) {
    const key = process.env.SENDER_API_KEY;
    const from = process.env.EMAIL_FROM;
    if (!key || !from) throw new Error("SENDER_API_KEY / EMAIL_FROM are not set");
    const res = await fetch("https://api.sender.net/v2/message/send", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        from: { email: from, name: process.env.EMAIL_FROM_NAME ?? "Ratan Mandir" },
        to: { email: to },
        ...mail,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`Sender answered ${res.status}: ${await res.text().catch(() => "")}`);
  }

  private load(orderId: string) {
    return this.prisma.order.findUnique({ where: { id: orderId }, include });
  }

  private recipient(order: NonNullable<Awaited<ReturnType<OrderEmailService["load"]>>>) {
    return order.contactEmail ?? order.customer?.email ?? order.paymentEmail;
  }

  async confirmation(orderId: string): Promise<void> {
    try {
      const order = await this.load(orderId);
      const to = order && this.recipient(order);
      if (!order || !to) return;
      // Claim first, so the payment callback and webhook can't both send it.
      const { count } = await this.prisma.order.updateMany({
        where: { id: orderId, confirmationEmailSentAt: null },
        data: { confirmationEmailSentAt: new Date() },
      });
      if (!count) return;
      try {
        await this.deliver(to, orderEmail(order, undefined, process.env.STORE_URL));
      } catch (error) {
        await this.prisma.order.update({ where: { id: orderId }, data: { confirmationEmailSentAt: null } });
        throw error;
      }
    } catch (error) {
      console.error(`Confirmation email for order ${orderId} failed:`, (error as Error).message);
    }
  }

  async shippingUpdate(orderId: string): Promise<void> {
    try {
      const order = await this.load(orderId);
      const stage = order && shippingStage(order);
      const to = order && this.recipient(order);
      if (!order || !stage || !to) return;
      // The "Email status updates to customer" switch in admin Settings.
      const settings = await this.prisma.siteSetting.findUnique({ where: { key: SETTINGS_KEY } });
      if ((settings?.value as { emailCustomerUpdates?: boolean } | undefined)?.emailCustomerUpdates === false) return;
      const { count } = await this.prisma.order.updateMany({
        where: { id: orderId, NOT: { shippingEmailsSent: { has: stage } } },
        data: { shippingEmailsSent: { push: stage } },
      });
      if (!count) return;
      try {
        await this.deliver(to, orderEmail(order, stage, process.env.STORE_URL));
      } catch (error) {
        // Give the claim back so the next status event tries again.
        const current = await this.prisma.order.findUnique({ where: { id: orderId } });
        await this.prisma.order.update({
          where: { id: orderId },
          data: { shippingEmailsSent: current?.shippingEmailsSent.filter((s) => s !== stage) ?? [] },
        });
        throw error;
      }
    } catch (error) {
      console.error(`Shipping email for order ${orderId} failed:`, (error as Error).message);
    }
  }
}
