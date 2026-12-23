import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { CategoryType, ShippingStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";

const invalid = (what: string) => () => ({ status: 400, body: { error: `Invalid ${what}` } });
const num = (v: { toString(): string } | null | undefined) => (v ? Number(v.toString()) : 0);
const DAY_MS = 24 * 60 * 60 * 1000;

const SETTINGS_KEY = "adminSettings";
const settingsSchema = z.object({
  trackingWebhookUrl: z.string().trim().max(300).optional(),
  emailCustomerUpdates: z.boolean().optional(),
});
type AdminSettings = z.infer<typeof settingsSchema>;
const DEFAULT_SETTINGS: Required<AdminSettings> = { trackingWebhookUrl: "", emailCustomerUpdates: true };

const shippingPatchSchema = z.object({
  courier: z.string().trim().max(80).nullable().optional(),
  awb: z.string().trim().max(80).nullable().optional(),
  shippingStatus: z.nativeEnum(ShippingStatus).nullable().optional(),
  shippingNote: z.string().trim().max(200).nullable().optional(),
});

const categoryPatchSchema = z.object({
  status: z.enum(["LIVE", "COMING_SOON", "INACTIVE"]).optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

const CATEGORY_NAMES: Record<CategoryType, string> = {
  RUDRAKSHA: "Rudraksha",
  GEMSTONE: "Gemstones",
  ENERGY_STONE: "Energy Stones",
  SPIRITUAL_JEWELLERY: "Spiritual Jewellery",
  KARUNGALI: "Karungali",
  VASTU: "Vaastu",
  ZODIAC: "Rashi / Zodiac",
  GIFT_HAMPER: "Gift Hampers",
};

@Controller("admin")
@UseGuards(AdminGuard)
export class AdminOpsController {
  constructor(private readonly prisma: PrismaService) {}

  // ----------------------------------------------------------- shipping ----

  @Get("shipping")
  async shipping(@Query("q") q?: string, @Query("status") status?: string) {
    const orders = await this.prisma.order.findMany({
      where: { status: { in: ["PAID", "SHIPPED", "DELIVERED"] } },
      orderBy: { createdAt: "desc" },
      take: 300,
      include: { customer: { select: { name: true } } },
    });
    const rows = orders.map((o) => ({
      id: o.id,
      orderNumber: o.orderNumber,
      customer: o.customer?.name ?? "Guest",
      courier: o.courier,
      awb: o.awb,
      // "NOT_SHIPPED" = paid but no courier status yet.
      status: o.shippingStatus ?? (o.status === "DELIVERED" ? "DELIVERED" : "NOT_SHIPPED"),
      note: o.shippingNote,
      updatedAt: (o.shippingUpdatedAt ?? o.createdAt).toISOString(),
    }));
    const since = Date.now() - 30 * DAY_MS;
    const counts: Record<string, number> = {
      NOT_SHIPPED: 0, PICKUP_PENDING: 0, IN_TRANSIT: 0, OUT_FOR_DELIVERY: 0, DELIVERY_FAILED: 0, RETURNING: 0, DELIVERED: 0,
    };
    for (const [i, r] of rows.entries()) {
      if (r.status === "DELIVERED" && orders[i].createdAt.getTime() < since) continue;
      counts[r.status] = (counts[r.status] ?? 0) + 1;
    }
    const needle = q?.trim().toLowerCase();
    const filtered = rows.filter(
      (r) =>
        (!status || status === "ALL" || r.status === status) &&
        (!needle || String(r.orderNumber).includes(needle.replace("#", "")) || r.customer.toLowerCase().includes(needle) || (r.awb ?? "").toLowerCase().includes(needle))
    );
    return { counts, rows: filtered };
  }

  @Patch("shipping/:orderId")
  async updateShipping(@Param("orderId") orderId: string, @Body() body: unknown) {
    const data = parseOrThrow(shippingPatchSchema, body, invalid("shipping update"));
    const order = await this.prisma.order.findUnique({ where: { id: orderId } });
    if (!order) throw notFound("Order");
    const next: Record<string, unknown> = { ...data, shippingUpdatedAt: new Date() };
    // Keep the order's own status in step with the parcel.
    if (data.shippingStatus === "DELIVERED") next.status = "DELIVERED";
    else if (data.shippingStatus && order.status === "PAID") next.status = "SHIPPED";
    const updated = await this.prisma.order.update({ where: { id: orderId }, data: next });
    return { order: { id: updated.id, status: updated.status, shippingStatus: updated.shippingStatus } };
  }

  // ------------------------------------------------------------ settings ----

  @Get("settings")
  async settings() {
    const row = await this.prisma.siteSetting.findUnique({ where: { key: SETTINGS_KEY } });
    const stored = (row?.value ?? {}) as Partial<AdminSettings>;
    const lastEvent = await this.prisma.order.findFirst({
      where: { shippingUpdatedAt: { not: null } },
      orderBy: { shippingUpdatedAt: "desc" },
      select: { shippingUpdatedAt: true },
    });
    return {
      settings: { ...DEFAULT_SETTINGS, ...stored },
      // Credentials stay in server env vars and are only reported as present or not.
      courier: {
        credentialsConfigured: Boolean(process.env.SHIPROCKET_EMAIL && process.env.SHIPROCKET_PASSWORD),
        webhookSecretConfigured: Boolean(process.env.COURIER_WEBHOOK_TOKEN),
        lastStatusAt: lastEvent?.shippingUpdatedAt?.toISOString() ?? null,
      },
    };
  }

  @Put("settings")
  async saveSettings(@Body() body: unknown) {
    const data = parseOrThrow(settingsSchema, body, invalid("settings"));
    const row = await this.prisma.siteSetting.findUnique({ where: { key: SETTINGS_KEY } });
    const merged = { ...DEFAULT_SETTINGS, ...((row?.value ?? {}) as object), ...data };
    await this.prisma.siteSetting.upsert({
      where: { key: SETTINGS_KEY },
      update: { value: merged },
      create: { key: SETTINGS_KEY, value: merged },
    });
    return { settings: merged };
  }

  @Post("settings/test-connection")
  testConnection() {
    // Only checks that the server is configured; it does not call the courier.
    const credentials = Boolean(process.env.SHIPROCKET_EMAIL && process.env.SHIPROCKET_PASSWORD);
    const secret = Boolean(process.env.COURIER_WEBHOOK_TOKEN);
    return {
      ok: credentials && secret,
      message: credentials && secret
        ? "Server is configured for courier updates."
        : `Missing on the server: ${[!credentials && "SHIPROCKET_EMAIL / SHIPROCKET_PASSWORD", !secret && "COURIER_WEBHOOK_TOKEN"].filter(Boolean).join(", ")}`,
    };
  }

  // ---------------------------------------------------------- categories ----

  @Get("categories")
  async categories() {
    const [configs, products, variants] = await Promise.all([
      this.prisma.categoryConfig.findMany(),
      this.prisma.product.groupBy({ by: ["categoryType"], _count: { _all: true } }),
      this.prisma.product.findMany({ select: { categoryType: true, mukhiNumber: true, gemstoneName: true } }),
    ]);
    const types = Object.keys(CATEGORY_NAMES) as CategoryType[];
    const rows = types.map((type, i) => {
      const cfg = configs.find((c) => c.type === type);
      const subs = new Set(
        variants.filter((p) => p.categoryType === type).map((p) => p.mukhiNumber ?? p.gemstoneName).filter((v) => v != null)
      );
      return {
        type,
        name: CATEGORY_NAMES[type],
        status: cfg?.status ?? "LIVE",
        sortOrder: cfg?.sortOrder ?? i + 1,
        subCategories: subs.size,
        products: products.find((p) => p.categoryType === type)?._count._all ?? 0,
      };
    });
    rows.sort((a, b) => a.sortOrder - b.sortOrder);
    return { categories: rows };
  }

  @Patch("categories/:type")
  async updateCategory(@Param("type") type: string, @Body() body: unknown) {
    if (!(type in CATEGORY_NAMES)) throw notFound("Category");
    const data = parseOrThrow(categoryPatchSchema, body, invalid("category"));
    const cfg = await this.prisma.categoryConfig.upsert({
      where: { type: type as CategoryType },
      update: data,
      create: { type: type as CategoryType, ...data },
    });
    return { category: cfg };
  }

  // ------------------------------------------------------------- reports ----

  @Get("reports")
  async reports(@Query("days") daysParam?: string) {
    const days = [7, 30, 90, 365].includes(Number(daysParam)) ? Number(daysParam) : 30;
    const since = new Date(Date.now() - days * DAY_MS);
    const paid = { in: ["PAID", "SHIPPED", "DELIVERED"] as ("PAID" | "SHIPPED" | "DELIVERED")[] };

    const [orders, items, customers, invoices, returning] = await Promise.all([
      this.prisma.order.findMany({ where: { createdAt: { gte: since } }, select: { status: true, totalAmount: true, discountAmount: true, customerId: true } }),
      this.prisma.orderItem.findMany({
        where: { order: { status: paid, createdAt: { gte: since } }, isFree: false },
        select: { quantity: true, priceAtPurchase: true, product: { select: { name: true, categoryType: true } } },
      }),
      this.prisma.customer.count({ where: { createdAt: { gte: since } } }),
      this.prisma.invoice.aggregate({ where: { issuedAt: { gte: since } }, _sum: { taxAmount: true, taxableValue: true }, _count: { _all: true } }),
      this.prisma.order.groupBy({ by: ["customerId"], where: { status: paid, customerId: { not: null } }, _count: { _all: true } }),
    ]);

    const paidOrders = orders.filter((o) => o.status !== "PENDING" && o.status !== "CANCELLED");
    const revenue = paidOrders.reduce((s, o) => s + num(o.totalAmount), 0);
    const discounts = paidOrders.reduce((s, o) => s + num(o.discountAmount), 0);
    const cancelled = orders.filter((o) => o.status === "CANCELLED").length;

    const byProduct = new Map<string, { name: string; sold: number; revenue: number }>();
    const byCategory = new Map<string, number>();
    for (const i of items) {
      const total = num(i.priceAtPurchase) * i.quantity;
      const p = byProduct.get(i.product.name) ?? { name: i.product.name, sold: 0, revenue: 0 };
      p.sold += i.quantity;
      p.revenue += total;
      byProduct.set(i.product.name, p);
      byCategory.set(i.product.categoryType, (byCategory.get(i.product.categoryType) ?? 0) + total);
    }

    return {
      days,
      revenue,
      orders: orders.length,
      paidOrders: paidOrders.length,
      cancelledOrders: cancelled,
      avgOrder: paidOrders.length ? Math.round(revenue / paidOrders.length) : 0,
      discounts,
      newCustomers: customers,
      repeatCustomers: returning.filter((r) => r._count._all > 1).length,
      totalBuyers: returning.length,
      gst: {
        invoices: invoices._count._all,
        taxableValue: num(invoices._sum.taxableValue),
        taxAmount: num(invoices._sum.taxAmount),
      },
      topProducts: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10),
      byCategory: [...byCategory.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total),
    };
  }
}
