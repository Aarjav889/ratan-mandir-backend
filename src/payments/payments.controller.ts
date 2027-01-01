import { Controller, HttpCode, HttpException, Post, Req } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { RazorpayService } from "./razorpay.service";
import { OrdersService } from "../orders/orders.service";

/**
 * Razorpay webhook handler.
 *
 * Configure https://<your-domain>/api/webhook/razorpay in the Razorpay
 * Dashboard (Settings -> Webhooks), subscribed to at least "payment.captured",
 * and set RAZORPAY_WEBHOOK_SECRET to the secret shown there.
 */
@Controller("webhook")
export class PaymentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly razorpay: RazorpayService,
    private readonly orders: OrdersService
  ) {}

  @Post("razorpay")
  @HttpCode(200)
  async razorpayWebhook(@Req() req: RawBodyRequest<Request>) {
    const rawBody = req.rawBody?.toString("utf8") ?? "";
    const signature = req.header("x-razorpay-signature") ?? "";

    if (!this.razorpay.verifyWebhookSignature(rawBody, signature)) {
      throw new HttpException({ error: "Invalid webhook signature" }, 400);
    }

    let payload: { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string; contact?: string; email?: string } } } };
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new HttpException({ error: "Invalid JSON body" }, 400);
    }

    const paymentEntity = payload.payload?.payment?.entity;
    if (payload.event === "payment.captured" && paymentEntity?.order_id) {
      const order = await this.prisma.order.findFirst({ where: { razorpayOrderId: paymentEntity.order_id } });
      if (order) {
        await this.orders.recordPayerContact(order.id, paymentEntity);
        // Marks paid, takes stock and issues the GST invoice (idempotent).
        // A sold-out conflict must not make Razorpay retry the webhook forever.
        try {
          await this.orders.markPaid(order.id, paymentEntity.id ?? order.razorpayPaymentId);
        } catch (error) {
          console.error(`Webhook: could not mark order ${order.id} paid: ${(error as Error).message}`);
        }
      }
    }

    // Razorpay expects a 2xx response to acknowledge receipt.
    return { received: true };
  }
}
