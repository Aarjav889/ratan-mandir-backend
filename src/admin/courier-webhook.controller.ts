import { Body, Controller, Headers, HttpCode, HttpException, Post } from "@nestjs/common";
import { ShippingStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { OrderEmailService } from "../mail/order-email.service";

// Courier (Shiprocket) status text -> our ShippingStatus. Unknown text is ignored.
function mapStatus(raw: string): ShippingStatus | null {
  const s = raw.toLowerCase();
  if (s.includes("out for delivery")) return "OUT_FOR_DELIVERY";
  if (s.includes("rto") || s.includes("return")) return "RETURNING";
  if (s.includes("undelivered") || s.includes("failed") || s.includes("not available")) return "DELIVERY_FAILED";
  if (s.includes("delivered")) return "DELIVERED";
  if (s.includes("pickup") || s.includes("manifest") || s.includes("awb assigned")) return "PICKUP_PENDING";
  if (s.includes("transit") || s.includes("shipped") || s.includes("picked up") || s.includes("reached")) return "IN_TRANSIT";
  return null;
}

@Controller("webhooks")
export class CourierWebhookController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly emails: OrderEmailService
  ) {}

  @Post("courier-tracking")
  @HttpCode(200)
  async tracking(@Headers("x-api-key") key: string | undefined, @Body() body: Record<string, unknown>) {
    const secret = process.env.COURIER_WEBHOOK_TOKEN;
    if (!secret || key !== secret) throw new HttpException({ error: "Unauthorized" }, 401);

    const awb = typeof body.awb === "string" ? body.awb : null;
    const orderNo = Number(String(body.order_id ?? "").replace(/\D/g, ""));
    const status = mapStatus(String(body.current_status ?? ""));
    if (!status || (!awb && !orderNo)) return { ok: true, ignored: true };

    const order = await this.prisma.order.findFirst({
      where: { OR: [...(awb ? [{ awb }] : []), ...(orderNo ? [{ orderNumber: orderNo }] : [])] },
    });
    if (!order) return { ok: true, ignored: true };

    await this.prisma.order.update({
      where: { id: order.id },
      data: {
        shippingStatus: status,
        awb: awb ?? order.awb,
        courier: typeof body.courier_name === "string" ? body.courier_name : order.courier,
        shippingNote: String(body.current_status ?? "").slice(0, 200),
        shippingUpdatedAt: new Date(),
        ...(status === "DELIVERED" ? { status: "DELIVERED" } : order.status === "PAID" && status !== "PICKUP_PENDING" ? { status: "SHIPPED" } : {}),
      },
    });
    void this.emails.shippingUpdate(order.id);
    return { ok: true };
  }
}
