import { HttpException, Injectable, Logger } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { amountInWords, computeInvoice } from "./invoice-calc";
import { resolveState } from "./gst-states";
import { SELLER } from "./seller";
import type { InvoiceData } from "./invoice-types";
import { renderInvoicePdf } from "./invoice-pdf";

/** Orders in these states have been paid, so they get a tax invoice. */
const INVOICEABLE = ["PAID", "SHIPPED", "DELIVERED"] as const;

/** Indian financial year (April-March) of a date, e.g. "2026-27". Uses IST. */
export function financialYearOf(date: Date): string {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  const year = ist.getUTCFullYear();
  const startYear = ist.getUTCMonth() >= 3 ? year : year - 1; // month 3 = April
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

@Injectable()
export class InvoicesService {
  private readonly logger = new Logger(InvoicesService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Issues the invoice for an order (once). Returns the existing invoice if one
   * was already issued. The number is allocated inside the same transaction as
   * the invoice insert, so a failure never leaves a gap in the sequence.
   */
  async issueForOrder(orderId: string) {
    const existing = await this.prisma.invoice.findUnique({ where: { orderId } });
    if (existing) return existing;

    const order = await this.prisma.order.findUnique({
      where: { id: orderId },
      include: {
        customer: true,
        shippingAddress: true,
        coupon: true,
        items: { include: { product: true, variant: true } },
      },
    });
    if (!order) throw new HttpException({ error: "Order not found" }, 404);
    if (!(INVOICEABLE as readonly string[]).includes(order.status)) {
      throw new HttpException(
        { error: "A tax invoice can only be issued once the order is paid." },
        409
      );
    }

    if (order.items.length === 0) {
      throw new HttpException(
        { error: "This order has no items recorded, so a tax invoice can't be created for it." },
        409
      );
    }

    const address = order.shippingAddress;
    const state = resolveState(address?.state);
    const isInterState = state?.code !== SELLER.stateCode;
    const stateName = state?.name ?? address?.state ?? "";

    const computed = computeInvoice({
      lines: order.items.map((item) => ({
        name:
          (item.variant ? `${item.product.name} (${item.variant.label})` : item.product.name) +
          (item.isFree ? " (free gift)" : ""),
        hsn: item.product.hsnCode,
        qty: item.quantity,
        unitPrice: Number(item.priceAtPurchase),
        gstRate: Number(item.product.gstRate),
      })),
      discountTotal: Number(order.discountAmount ?? 0),
      isInterState,
    });

    const buyerName = order.customer?.name ?? "Customer";
    const addressLines = address
      ? [
          address.line1,
          ...(address.line2 ? [address.line2] : []),
          `${address.city}, ${address.state} - ${address.pincode}`,
        ]
      : [];

    const issuedAt = new Date();
    const financialYear = financialYearOf(issuedAt);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const counter = await tx.invoiceCounter.upsert({
          where: { financialYear },
          update: { lastNumber: { increment: 1 } },
          create: { financialYear, lastNumber: 1 },
        });
        const sequence = counter.lastNumber;
        const invoiceNumber = `RM/${financialYear}/${String(sequence).padStart(4, "0")}`;

        const data: InvoiceData = {
          invoiceNumber,
          issuedAt: issuedAt.toISOString(),
          orderId: order.id,
          orderNumber: order.orderNumber,
          paymentStatus: "Paid",
          seller: SELLER,
          buyer: {
            name: buyerName,
            addressLines,
            gstin: order.buyerGstin,
            phone: order.customer?.phone ?? address?.phone ?? null,
            email: order.customer?.email ?? null,
          },
          shipTo: { name: buyerName, addressLines },
          placeOfSupply: { stateName, stateCode: state?.code ?? null },
          isInterState,
          reverseCharge: "No",
          lines: computed.lines,
          taxGroups: computed.taxGroups,
          totals: computed.totals,
          amountInWords: amountInWords(computed.totals.grandTotal),
          payment: {
            method: "Online (Razorpay)",
            transactionId: order.razorpayPaymentId ?? order.razorpayOrderId,
          },
          couponCode: order.coupon?.code ?? null,
        };

        return tx.invoice.create({
          data: {
            invoiceNumber,
            financialYear,
            sequence,
            orderId: order.id,
            issuedAt,
            buyerName,
            placeOfSupply: stateName,
            isInterState,
            taxableValue: computed.totals.taxableTotal,
            taxAmount: computed.totals.taxTotal,
            grandTotal: computed.totals.grandTotal,
            data: data as unknown as Prisma.InputJsonValue,
          },
        });
      });
    } catch (error) {
      // Two requests raced to invoice the same order: the unique key on orderId
      // rolled this transaction back (number not consumed) — return the winner.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const winner = await this.prisma.invoice.findUnique({ where: { orderId } });
        if (winner) return winner;
      }
      throw error;
    }
  }

  /** Fire-and-forget safe wrapper for hooks (payment webhook, status change): never throws. */
  async tryIssueForOrder(orderId: string) {
    try {
      await this.issueForOrder(orderId);
    } catch (error) {
      this.logger.error(`Could not issue invoice for order ${orderId}: ${(error as Error).message}`);
    }
  }

  /** Issues invoices, oldest order first, for paid orders that don't have one yet. */
  async backfill() {
    const orders = await this.prisma.order.findMany({
      where: { status: { in: [...INVOICEABLE] }, invoice: null },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    let issued = 0;
    const skipped: { orderId: string; reason: string }[] = [];
    for (const { id } of orders) {
      try {
        await this.issueForOrder(id);
        issued++;
      } catch (error) {
        const body = error instanceof HttpException ? (error.getResponse() as { error?: string }) : null;
        skipped.push({ orderId: id, reason: body?.error ?? (error as Error).message });
      }
    }
    return { issued, skipped };
  }

  async list(filters: { q?: string; from?: string; to?: string }) {
    const where: Prisma.InvoiceWhereInput = {};
    if (filters.q?.trim()) {
      const q = filters.q.trim();
      where.OR = [
        { invoiceNumber: { contains: q, mode: "insensitive" } },
        { orderId: { contains: q, mode: "insensitive" } },
        { buyerName: { contains: q, mode: "insensitive" } },
      ];
    }
    const issuedAt: Prisma.DateTimeFilter = {};
    if (filters.from && !Number.isNaN(Date.parse(filters.from))) issuedAt.gte = new Date(filters.from);
    if (filters.to && !Number.isNaN(Date.parse(filters.to))) {
      const end = new Date(filters.to);
      end.setUTCHours(23, 59, 59, 999);
      issuedAt.lte = end;
    }
    if (issuedAt.gte || issuedAt.lte) where.issuedAt = issuedAt;

    const invoices = await this.prisma.invoice.findMany({
      where,
      orderBy: { issuedAt: "desc" },
      select: {
        id: true,
        invoiceNumber: true,
        issuedAt: true,
        orderId: true,
        buyerName: true,
        placeOfSupply: true,
        isInterState: true,
        taxableValue: true,
        taxAmount: true,
        grandTotal: true,
        order: { select: { status: true, orderNumber: true } },
      },
    });

    const sum = (f: (i: (typeof invoices)[number]) => Prisma.Decimal) =>
      invoices.reduce((a, i) => a + Number(f(i)), 0);
    return {
      invoices,
      totals: {
        count: invoices.length,
        taxable: Math.round(sum((i) => i.taxableValue) * 100) / 100,
        tax: Math.round(sum((i) => i.taxAmount) * 100) / 100,
        total: Math.round(sum((i) => i.grandTotal) * 100) / 100,
      },
    };
  }

  get(id: string) {
    return this.prisma.invoice.findUnique({ where: { id } });
  }

  async pdfFor(invoice: { data: Prisma.JsonValue }) {
    return renderInvoicePdf(invoice.data as unknown as InvoiceData);
  }
}
