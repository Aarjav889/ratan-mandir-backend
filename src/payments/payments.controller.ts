import { Controller, HttpCode, HttpException, Post, Req } from "@nestjs/common";
import type { RawBodyRequest } from "@nestjs/common";
import type { Request } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { RazorpayService } from "./razorpay.service";
import { InvoicesService } from "../invoices/invoices.service";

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
    private readonly invoices: InvoicesService
  ) {}

  @Post("razorpay")
  @HttpCode(200)
  async razorpayWebhook(@Req() req: RawBodyRequest<Request>) {
    const rawBody = req.rawBody?.toString("utf8") ?? "";
    const signature = req.header("x-razorpay-signature") ?? "";

    if (!this.razorpay.verifyWebhookSignature(rawBody, signature)) {
      throw new HttpException({ error: "Invalid webhook signature" }, 400);
    }

    let payload: { event?: string; payload?: { payment?: { entity?: { id?: string; order_id?: string } } } };
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new HttpException({ error: "Invalid JSON body" }, 400);
    }

    const paymentEntity = payload.payload?.payment?.entity;
    if (payload.event === "payment.captured" && paymentEntity?.order_id) {
      const order = await this.prisma.order.findFirst({ where: { razorpayOrderId: paymentEntity.order_id } });
      if (order) {
        await this.prisma.order.update({
          where: { id: order.id },
          data: { status: "PAID", razorpayPaymentId: paymentEntity.id ?? order.razorpayPaymentId },
        });
        // Payment confirmed -> issue the GST tax invoice (never fails the webhook).
        await this.invoices.tryIssueForOrder(order.id);
      }
    }

    // Razorpay expects a 2xx response to acknowledge receipt.
    return { received: true };
  }
}
