import { Body, Controller, Delete, Get, HttpCode, HttpException, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { InvoicesService } from "../invoices/invoices.service";
import { OrdersService } from "../orders/orders.service";
import { AdminDashboardService, parsePeriod } from "./admin-dashboard.service";
import { normalizeMobile } from "../lib/mobile";
import { ShiprocketError, ShiprocketService } from "../shiprocket/shiprocket.service";
import { shipmentPayload } from "./shipment-payload";

const parcelSchema = z.object({
  weight: z.number().positive().max(50),
  length: z.number().min(0.5).max(200),
  breadth: z.number().min(0.5).max(200),
  height: z.number().min(0.5).max(200),
});

const customerLoginSchema = z.object({
  mobile: z.string().transform((v, ctx) => {
    const n = normalizeMobile(v);
    if (!n) ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid 10-digit Indian mobile number" });
    return n as string;
  }),
});

const statusSchema = z.object({
  status: z.enum(["PENDING", "PAID", "SHIPPED", "DELIVERED", "CANCELLED"]),
});

@Controller("admin")
@UseGuards(AdminGuard)
export class AdminOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoicesService,
    private readonly orderService: OrdersService,
    private readonly dashboardService: AdminDashboardService,
    private readonly shiprocket: ShiprocketService
  ) {}

  @Get("dashboard")
  dashboard(@Query("period") period?: string) {
    return this.dashboardService.build(parsePeriod(period));
  }

  @Get("orders")
  async orders() {
    const orders = await this.prisma.order.findMany({
      include: {
        customer: true,
        shippingAddress: true,
        items: { include: { product: true, variant: true } },
        invoice: { select: { id: true, invoiceNumber: true } },
      },
      orderBy: { createdAt: "desc" },
    });
    return { orders };
  }

  @Get("orders/:id")
  async order(@Param("id") id: string) {
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: {
        customer: true,
        shippingAddress: true,
        coupon: true,
        items: { include: { product: true, variant: true } },
        invoice: { select: { id: true, invoiceNumber: true } },
      },
    });
    if (!order) throw notFound("Order");
    return { order };
  }

  @Patch("orders/:id")
  async updateStatus(@Param("id") id: string, @Body() body: unknown) {
    const { status } = parseOrThrow(statusSchema, body, () => ({
      status: 400,
      body: { error: "Invalid status" },
    }));
    try {
      // Handles stock (take on first payment, give back on cancel) and invoice issue.
      const order = await this.orderService.setStatus(id, status);
      return { order };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw notFound("Order");
    }
  }

  /** Books a paid order in Shiprocket. */
  @Post("orders/:id/shipment")
  @HttpCode(200)
  async createShipment(@Param("id") id: string, @Body() body: unknown) {
    const size = parseOrThrow(parcelSchema, body, () => ({
      status: 400,
      body: { error: "Enter the parcel weight (kg) and size (cm)." },
    }));
    const order = await this.prisma.order.findUnique({
      where: { id },
      include: { customer: true, shippingAddress: true, items: { include: { product: true, variant: true } } },
    });
    if (!order) throw notFound("Order");
    if (order.status !== "PAID") throw new HttpException({ error: "Only paid, unshipped orders can be booked." }, 409);
    if (order.shiprocketShipmentId || order.awb) {
      throw new HttpException({ error: "This order already has a shipment." }, 409);
    }
    const { shippingAddress } = order;
    if (!shippingAddress) throw new HttpException({ error: "This order has no shipping address." }, 409);
    const pickup = process.env.SHIPROCKET_PICKUP_LOCATION;
    if (!pickup) throw new HttpException({ error: "SHIPROCKET_PICKUP_LOCATION is not set on the server." }, 503);

    try {
      const result = await this.shiprocket.createOrder(
        shipmentPayload({ ...order, shippingAddress }, size, pickup, process.env.SHIPROCKET_EMAIL ?? "")
      );
      const updated = await this.prisma.order.update({
        where: { id },
        data: {
          shiprocketOrderId: result.order_id ? String(result.order_id) : null,
          shiprocketShipmentId: String(result.shipment_id),
          ...(result.awb_code
            ? {
                awb: result.awb_code,
                courier: result.courier_name ?? null,
                shippingStatus: "PICKUP_PENDING",
                shippingUpdatedAt: new Date(),
              }
            : {}),
        },
      });
      return { order: { shiprocketOrderId: updated.shiprocketOrderId, shiprocketShipmentId: updated.shiprocketShipmentId } };
    } catch (error) {
      if (error instanceof ShiprocketError) throw new HttpException({ error: error.message }, 502);
      throw error;
    }
  }

  @Get("customers")
  async customers() {
    const customers = await this.prisma.customer.findMany({
      include: {
        orders: {
          select: {
            id: true,
            orderNumber: true,
            status: true,
            totalAmount: true,
            createdAt: true,
            shippingAddress: { select: { city: true } },
            items: { select: { quantity: true, priceAtPurchase: true, product: { select: { categoryType: true } } } },
          },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    return {
      customers: customers.map((c) => {
        const byCategory = new Map<string, number>();
        for (const o of c.orders) {
          if (o.status === "PENDING" || o.status === "CANCELLED") continue;
          for (const i of o.items) {
            byCategory.set(i.product.categoryType, (byCategory.get(i.product.categoryType) ?? 0) + Number(i.priceAtPurchase) * i.quantity);
          }
        }
        return {
          id: c.id,
          name: c.name,
          email: c.email,
          phone: c.phone,
          loginPhone: c.loginPhone,
          createdAt: c.createdAt,
          orderCount: c.orders.length,
          totalSpent: c.orders.reduce((sum, o) => sum + Number(o.totalAmount), 0),
          lastOrderAt: c.orders[0]?.createdAt ?? null,
          city: c.orders.find((o) => o.shippingAddress)?.shippingAddress?.city ?? null,
          topCategories: [...byCategory.entries()]
            .map(([category, total]) => ({ category, total }))
            .sort((x, y) => y.total - x.total)
            .slice(0, 3),
          recentOrders: c.orders.slice(0, 3).map((o) => ({ id: o.id, orderNumber: o.orderNumber, status: o.status })),
        };
      }),
    };
  }

  // Lets support fix an account's login mobile (customer then logs in with a WhatsApp code).
  @Patch("customers/:id/login")
  async setCustomerLogin(@Param("id") id: string, @Body() body: unknown) {
    const { mobile } = parseOrThrow(customerLoginSchema, body, (e) => ({
      status: 400,
      body: { error: e.issues[0]?.message ?? "Invalid details" },
    }));
    const customer = await this.prisma.customer.findUnique({ where: { id }, select: { id: true } });
    if (!customer) throw notFound("Customer");
    const taken = await this.prisma.customer.findUnique({ where: { loginPhone: mobile }, select: { id: true } });
    if (taken && taken.id !== id) {
      throw new HttpException({ error: "That mobile number is already used by another customer." }, 409);
    }
    const updated = await this.prisma.customer.update({
      where: { id },
      data: { loginPhone: mobile },
      select: { id: true, loginPhone: true },
    });
    return { customer: updated };
  }

  @Get("reviews")
  async reviews() {
    const reviews = await this.prisma.review.findMany({
      include: { product: { select: { name: true, slug: true } } },
      orderBy: { createdAt: "desc" },
    });
    return { reviews };
  }

  // Reviews have no foreign keys pointing at them, so a hard delete is safe.
  @Delete("reviews/:id")
  async deleteReview(@Param("id") id: string) {
    try {
      await this.prisma.review.delete({ where: { id } });
      return { ok: true };
    } catch {
      throw notFound("Review");
    }
  }
}
