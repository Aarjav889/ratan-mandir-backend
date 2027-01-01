import { Body, Controller, Get, Param, Patch, Post, Put, Query, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { CategoryType, ShippingStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { ShiprocketService } from "../shiprocket/shiprocket.service";
import { OrderEmailService } from "../mail/order-email.service";
import { notFound, parseOrThrow } from "../common/zod";
import { clearCategoryVisibilityCache } from "../catalog/category-visibility";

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
  displayName: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().max(200).nullable().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

const CATEGORY_NAMES: Record<Exclude<CategoryType, "CUSTOM">, string> = {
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
  constructor(
    private readonly prisma: PrismaService,
    private readonly shiprocket: ShiprocketService,
    private readonly emails: OrderEmailService
  ) {}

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
    void this.emails.shippingUpdate(updated.id);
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
  async testConnection() {
    const missing = ["SHIPROCKET_EMAIL", "SHIPROCKET_PASSWORD", "SHIPROCKET_PICKUP_LOCATION", "COURIER_WEBHOOK_TOKEN"].filter(
      (name) => !process.env[name]
    );
    if (this.shiprocket.isConfigured()) {
      try {
        await this.shiprocket.login(true);
      } catch (error) {
        return { ok: false, message: (error as Error).message };
      }
    }
    return missing.length
      ? { ok: false, message: `Missing on the server: ${missing.join(", ")}` }
      : { ok: true, message: "Shiprocket login works and the server is configured." };
  }

  // ---------------------------------------------------------- categories ----

  @Get("categories")
  async categories() {
    const [configs, products, variants, customRows] = await Promise.all([
      this.prisma.categoryConfig.findMany(),
      this.prisma.product.groupBy({ by: ["categoryType"], _count: { _all: true } }),
      this.prisma.product.findMany({ select: { categoryType: true, mukhiNumber: true, gemstoneName: true } }),
      this.prisma.customCategory.findMany({ include: { _count: { select: { subCategories: true, products: true } } } }),
    ]);
    const types = Object.keys(CATEGORY_NAMES) as Exclude<CategoryType, "CUSTOM">[];
    const rows = types.map((type, i) => {
      const cfg = configs.find((c) => c.type === type);
      const subs = new Set(
        variants.filter((p) => p.categoryType === type).map((p) => p.mukhiNumber ?? p.gemstoneName).filter((v) => v != null)
      );
      return {
        kind: "builtin" as const,
        type,
        name: cfg?.displayName || CATEGORY_NAMES[type],
        description: cfg?.description ?? "",
        status: cfg?.status ?? "LIVE",
        sortOrder: cfg?.sortOrder ?? i + 1,
        subCategories: subs.size,
        products: products.find((p) => p.categoryType === type)?._count._all ?? 0,
      };
    });
    const custom = customRows.map((c) => ({
      kind: "custom" as const,
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      status: c.status,
      sortOrder: c.sortOrder,
      subCategories: c._count.subCategories,
      products: c._count.products,
    }));
    const all = [...rows, ...custom].sort((a, b) => a.sortOrder - b.sortOrder);
    return { categories: all };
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
    clearCategoryVisibilityCache();
    return { category: cfg };
  }

  // ------------------------------------------------------------- reports ----

  @Get("reports")
  async reports(@Query("days") daysParam?: string) {
    const days = [7, 30, 90, 365].includes(Number(daysParam)) ? Number(daysParam) : 30;
    const since = new Date(Date.now() - days * DAY_MS);
    const paid = { in: ["PAID", "SHIPPED", "DELIVERED"] as ("PAID" | "SHIPPED" | "DELIVERED")[] };
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setDate(1);
    sixMonthsAgo.setHours(0, 0, 0, 0);
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 5);

    const [periodOrders, monthOrders, invoices, buyers, coupons] = await Promise.all([
      this.prisma.order.findMany({
        where: { status: paid, createdAt: { gte: since } },
        select: {
          totalAmount: true,
          customerId: true,
          createdAt: true,
          customer: { select: { name: true } },
          shippingAddress: { select: { state: true } },
        },
      }),
      this.prisma.order.findMany({ where: { status: paid, createdAt: { gte: sixMonthsAgo } }, select: { totalAmount: true, createdAt: true } }),
      this.prisma.invoice.findMany({ where: { issuedAt: { gte: since } }, select: { isInterState: true, taxAmount: true, taxableValue: true, grandTotal: true } }),
      this.prisma.order.groupBy({ by: ["customerId"], where: { status: paid, customerId: { not: null } }, _count: { _all: true } }),
      this.prisma.coupon.findMany({ select: { id: true, code: true } }),
    ]);

    const couponUsage = await this.prisma.order.groupBy({
      by: ["couponId"],
      where: { status: paid, couponId: { not: null }, createdAt: { gte: since } },
      _count: { _all: true },
      _sum: { discountAmount: true, totalAmount: true },
    });

    // Monthly sales, oldest first, last 6 calendar months.
    const months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date(sixMonthsAgo);
      d.setMonth(d.getMonth() + i);
      return { key: `${d.getFullYear()}-${d.getMonth()}`, label: d.toLocaleString("en-IN", { month: "short" }), total: 0 };
    });
    for (const o of monthOrders) {
      const m = months.find((x) => x.key === `${o.createdAt.getFullYear()}-${o.createdAt.getMonth()}`);
      if (m) m.total += num(o.totalAmount);
    }

    const byState = new Map<string, number>();
    const byCustomer = new Map<string, { name: string; orders: number; spent: number; last: Date }>();
    for (const o of periodOrders) {
      const st = o.shippingAddress?.state ?? "Unknown";
      byState.set(st, (byState.get(st) ?? 0) + num(o.totalAmount));
      if (o.customerId) {
        const c = byCustomer.get(o.customerId) ?? { name: o.customer?.name ?? "Customer", orders: 0, spent: 0, last: o.createdAt };
        c.orders += 1;
        c.spent += num(o.totalAmount);
        if (o.createdAt > c.last) c.last = o.createdAt;
        byCustomer.set(o.customerId, c);
      }
    }

    const sum = (arr: { toString(): string }[]) => arr.reduce<number>((s, v) => s + num(v), 0);
    const igst = sum(invoices.filter((i) => i.isInterState).map((i) => i.taxAmount));
    const gstTotal = sum(invoices.map((i) => i.taxAmount));
    const repeat = buyers.filter((b) => b._count._all > 1).length;

    return {
      days,
      invoiceTotal: sum(invoices.map((i) => i.grandTotal)),
      taxableValue: sum(invoices.map((i) => i.taxableValue)),
      gstTotal,
      igst,
      cgstSgst: gstTotal - igst,
      repeatPercent: buyers.length ? Math.round((repeat / buyers.length) * 100) : 0,
      monthlySales: months.map(({ label, total }) => ({ label, total })),
      salesByState: [...byState.entries()].map(([state, total]) => ({ state, total })).sort((a, b) => b.total - a.total).slice(0, 8),
      topCustomers: [...byCustomer.values()]
        .sort((a, b) => b.spent - a.spent)
        .slice(0, 5)
        .map((c) => ({ name: c.name, orders: c.orders, spent: c.spent, lastOrderAt: c.last.toISOString() })),
      couponResults: couponUsage
        .map((u) => ({
          code: coupons.find((c) => c.id === u.couponId)?.code ?? "Deleted coupon",
          used: u._count._all,
          discountGiven: num(u._sum.discountAmount),
          sales: num(u._sum.totalAmount),
        }))
        .sort((a, b) => b.sales - a.sales),
    };
  }
}
