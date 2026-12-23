import { Body, Controller, Delete, Get, HttpException, Param, Patch, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { InvoicesService } from "../invoices/invoices.service";
import { OrdersService } from "../orders/orders.service";
import { normalizeMobile } from "../lib/mobile";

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
    private readonly orderService: OrdersService
  ) {}

  @Get("dashboard")
  async dashboard() {
    const [totalProducts, activeProducts, totalOrders, pendingOrders, lowStockVariants, revenueResult] =
      await Promise.all([
        this.prisma.product.count(),
        this.prisma.product.count({ where: { isActive: true } }),
        this.prisma.order.count(),
        this.prisma.order.count({ where: { status: "PENDING" } }),
        this.prisma.productVariant.count({ where: { stock: { lte: 3 } } }),
        this.prisma.order.aggregate({
          where: { status: { in: ["PAID", "SHIPPED", "DELIVERED"] } },
          _sum: { totalAmount: true },
        }),
      ]);

    return {
      totalProducts,
      activeProducts,
      inactiveProducts: totalProducts - activeProducts,
      totalOrders,
      pendingOrders,
      lowStockVariants,
      revenue: revenueResult._sum.totalAmount?.toString() ?? "0",
    };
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

  @Get("customers")
  async customers() {
    const customers = await this.prisma.customer.findMany({
      include: { orders: { select: { totalAmount: true } }, _count: { select: { orders: true } } },
      orderBy: { createdAt: "desc" },
    });

    return {
      customers: customers.map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        loginPhone: c.loginPhone,
        createdAt: c.createdAt,
        orderCount: c._count.orders,
        totalSpent: c.orders.reduce((sum, o) => sum + Number(o.totalAmount), 0),
      })),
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
