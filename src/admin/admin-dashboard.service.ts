import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

export type DashboardPeriod = "today" | "7d" | "30d" | "year";

const PAID_STATUSES = ["PAID", "SHIPPED", "DELIVERED"] as const;
const DAY_MS = 24 * 60 * 60 * 1000;

export function parsePeriod(value: unknown): DashboardPeriod {
  return value === "today" || value === "7d" || value === "year" ? value : "30d";
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function periodRange(period: DashboardPeriod, now: Date) {
  const todayStart = startOfDay(now);
  let start: Date;
  if (period === "today") start = todayStart;
  else if (period === "7d") start = new Date(todayStart.getTime() - 6 * DAY_MS);
  else if (period === "year") start = new Date(now.getFullYear(), 0, 1);
  else start = new Date(todayStart.getTime() - 29 * DAY_MS);
  const length = now.getTime() - start.getTime();
  const prevStart = new Date(start.getTime() - length);
  return { start, prevStart, end: now };
}

const num = (v: { toString(): string } | null | undefined) => (v ? Number(v.toString()) : 0);

/** Percent change vs the previous period; null when there is nothing to compare to. */
function delta(current: number, previous: number): number | null {
  if (previous === 0) return null;
  return Math.round(((current - previous) / previous) * 100);
}

@Injectable()
export class AdminDashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async build(period: DashboardPeriod) {
    const now = new Date();
    const { start, prevStart } = periodRange(period, now);
    const paid = { in: [...PAID_STATUSES] };

    const [
      totalProducts,
      activeProducts,
      totalOrders,
      pendingOrders,
      lowStockVariants,
      soldOutVariants,
      revenueAll,
      currentOrders,
      previousOrders,
      newCustomers,
      previousCustomers,
      statusGroups,
      toShipOldest,
      pendingAgg,
      missingInvoices,
      itemRows,
      latest,
    ] = await Promise.all([
      this.prisma.product.count(),
      this.prisma.product.count({ where: { isActive: true } }),
      this.prisma.order.count(),
      this.prisma.order.count({ where: { status: "PENDING" } }),
      this.prisma.productVariant.count({ where: { stock: { lte: 3 } } }),
      this.prisma.productVariant.count({ where: { stock: { lte: 0 } } }),
      this.prisma.order.aggregate({ where: { status: paid }, _sum: { totalAmount: true } }),
      this.prisma.order.findMany({
        where: { createdAt: { gte: start } },
        select: { status: true, totalAmount: true, createdAt: true },
      }),
      this.prisma.order.findMany({
        where: { createdAt: { gte: prevStart, lt: start } },
        select: { status: true, totalAmount: true, createdAt: true },
      }),
      this.prisma.customer.count({ where: { createdAt: { gte: start } } }),
      this.prisma.customer.count({ where: { createdAt: { gte: prevStart, lt: start } } }),
      this.prisma.order.groupBy({ by: ["status"], where: { createdAt: { gte: start } }, _count: { _all: true } }),
      this.prisma.order.findFirst({
        where: { status: "PAID" },
        orderBy: { createdAt: "asc" },
        select: { createdAt: true },
      }),
      this.prisma.order.aggregate({ where: { status: "PENDING" }, _sum: { totalAmount: true } }),
      this.prisma.order.count({ where: { status: paid, invoice: null } }),
      this.prisma.orderItem.findMany({
        where: { order: { status: paid, createdAt: { gte: start } }, isFree: false },
        select: {
          quantity: true,
          priceAtPurchase: true,
          product: { select: { id: true, name: true, categoryType: true, customCategory: { select: { name: true } } } },
        },
      }),
      this.prisma.order.findMany({
        orderBy: { createdAt: "desc" },
        take: 5,
        include: {
          customer: { select: { name: true } },
          items: { include: { product: { select: { name: true } } } },
        },
      }),
    ]);

    const toShip = await this.prisma.order.count({ where: { status: "PAID" } });

    const paidCurrent = currentOrders.filter((o) => o.status !== "PENDING" && o.status !== "CANCELLED");
    const paidPrevious = previousOrders.filter((o) => o.status !== "PENDING" && o.status !== "CANCELLED");
    const revenue = paidCurrent.reduce((s, o) => s + num(o.totalAmount), 0);
    const prevRevenue = paidPrevious.reduce((s, o) => s + num(o.totalAmount), 0);
    const avg = paidCurrent.length ? revenue / paidCurrent.length : 0;
    const prevAvg = paidPrevious.length ? prevRevenue / paidPrevious.length : 0;

    // Daily series (hourly buckets are overkill; "today" is a single point).
    const buckets = period === "year" ? 12 : period === "today" ? 1 : period === "7d" ? 7 : 30;
    const bucketOf = (d: Date, from: Date) =>
      period === "year"
        ? d.getMonth() - from.getMonth() + (d.getFullYear() - from.getFullYear()) * 12
        : Math.floor((startOfDay(d).getTime() - startOfDay(from).getTime()) / DAY_MS);
    const series = (orders: typeof currentOrders, from: Date) => {
      const rev = new Array<number>(buckets).fill(0);
      const cnt = new Array<number>(buckets).fill(0);
      for (const o of orders) {
        const i = bucketOf(o.createdAt, from);
        if (i < 0 || i >= buckets) continue;
        cnt[i] += 1;
        if (o.status !== "PENDING" && o.status !== "CANCELLED") rev[i] += num(o.totalAmount);
      }
      return { rev, cnt };
    };
    const cur = series(currentOrders, start);
    const prev = series(previousOrders, prevStart);

    const byCategory = new Map<string, number>();
    const byProduct = new Map<string, { name: string; sold: number; revenue: number }>();
    for (const row of itemRows) {
      const lineTotal = num(row.priceAtPurchase) * row.quantity;
      const categoryKey = row.product.categoryType === "CUSTOM" ? (row.product.customCategory?.name ?? "Custom") : row.product.categoryType;
      byCategory.set(categoryKey, (byCategory.get(categoryKey) ?? 0) + lineTotal);
      const p = byProduct.get(row.product.id) ?? { name: row.product.name, sold: 0, revenue: 0 };
      p.sold += row.quantity;
      p.revenue += lineTotal;
      byProduct.set(row.product.id, p);
    }

    const statusCount = (s: string) => statusGroups.find((g) => g.status === s)?._count._all ?? 0;

    return {
      // Legacy fields (kept so nothing else breaks)
      totalProducts,
      activeProducts,
      inactiveProducts: totalProducts - activeProducts,
      totalOrders,
      pendingOrders,
      lowStockVariants,
      revenue: revenueAll._sum.totalAmount?.toString() ?? "0",

      period,
      stats: {
        revenue: { value: revenue, delta: delta(revenue, prevRevenue), series: cur.rev },
        orders: { value: currentOrders.length, delta: delta(currentOrders.length, previousOrders.length), series: cur.cnt },
        avgOrder: { value: Math.round(avg), delta: delta(avg, prevAvg), series: cur.rev.map((r, i) => (cur.cnt[i] ? r / cur.cnt[i] : 0)) },
        newCustomers: { value: newCustomers, delta: delta(newCustomers, previousCustomers), series: [] as number[] },
      },
      revenueTrend: { current: cur.rev, previous: prev.rev, startsAt: start.toISOString() },
      statusCounts: {
        DELIVERED: statusCount("DELIVERED"),
        SHIPPED: statusCount("SHIPPED"),
        PAID: statusCount("PAID"),
        PENDING: statusCount("PENDING"),
        CANCELLED: statusCount("CANCELLED"),
      },
      needsAction: {
        toShip,
        oldestToShipDays: toShipOldest ? Math.floor((now.getTime() - toShipOldest.createdAt.getTime()) / DAY_MS) : 0,
        pendingPayments: pendingOrders,
        pendingValue: num(pendingAgg._sum.totalAmount),
        lowStock: lowStockVariants,
        soldOut: soldOutVariants,
        missingInvoices,
      },
      salesByCategory: [...byCategory.entries()]
        .map(([category, total]) => ({ category, total }))
        .sort((a, b) => b.total - a.total),
      bestSellers: [...byProduct.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5),
      latestOrders: latest.map((o) => ({
        id: o.id,
        orderNumber: o.orderNumber,
        customer: o.customer?.name ?? "Guest",
        items: o.items.map((i) => `${i.product.name} × ${i.quantity}`).join(", "),
        amount: num(o.totalAmount),
        status: o.status,
      })),
    };
  }
}
