import { Controller, Get, HttpCode, Param, Post, Query, Res, UseGuards, Req } from "@nestjs/common";
import type { Response } from "express";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard, AuthedRequest, CustomerGuard } from "../auth/guards";
import { notFound } from "../common/zod";
import { InvoicesService } from "./invoices.service";

const fileName = (invoiceNumber: string) => `Invoice-${invoiceNumber.replace(/\//g, "-")}.pdf`;

@Controller()
export class InvoicesController {
  constructor(
    private readonly invoices: InvoicesService,
    private readonly prisma: PrismaService
  ) {}

  private async sendPdf(res: Response, invoice: { invoiceNumber: string; data: any }, download: boolean) {
    const pdf = await this.invoices.pdfFor(invoice);
    res.set({
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.length),
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${fileName(invoice.invoiceNumber)}"`,
      "Cache-Control": "private, no-store",
    });
    res.end(pdf);
  }

  // ------------------------------------------------------------- admin ----

  @Get("admin/invoices")
  @UseGuards(AdminGuard)
  list(@Query("q") q?: string, @Query("from") from?: string, @Query("to") to?: string) {
    return this.invoices.list({ q, from, to });
  }

  // Declared before ":id" routes so "backfill" isn't read as an id.
  @Post("admin/invoices/backfill")
  @HttpCode(200)
  @UseGuards(AdminGuard)
  backfill() {
    return this.invoices.backfill();
  }

  @Get("admin/invoices/:id")
  @UseGuards(AdminGuard)
  async get(@Param("id") id: string) {
    const invoice = await this.invoices.get(id);
    if (!invoice) throw notFound("Invoice");
    return { invoice };
  }

  @Get("admin/invoices/:id/pdf")
  @UseGuards(AdminGuard)
  async adminPdf(@Param("id") id: string, @Query("download") download: string | undefined, @Res() res: Response) {
    const invoice = await this.invoices.get(id);
    if (!invoice) throw notFound("Invoice");
    await this.sendPdf(res, invoice, download === "1");
  }

  @Post("admin/orders/:id/invoice")
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async issue(@Param("id") orderId: string) {
    return { invoice: await this.invoices.issueForOrder(orderId) };
  }

  // ---------------------------------------------------------- customer ----

  @Get("account/orders/:id/invoice")
  @UseGuards(CustomerGuard)
  async customerPdf(@Param("id") orderId: string, @Req() req: AuthedRequest, @Res() res: Response) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { orderId, order: { customerId: req.customer!.customerId } },
    });
    if (!invoice) throw notFound("Invoice");
    await this.sendPdf(res, invoice, true);
  }
}
