import PDFDocument from "pdfkit";
import { existsSync } from "fs";
import path from "path";
import type { InvoiceData } from "./invoice-types";

// Colours taken from the client's invoice template.
const GOLD = "#9A7B3A";
const BEIGE = "#F3EEE6";
const INK = "#222222";
const GREY = "#777777";

const LEFT = 56;
const RIGHT = 539; // A4 width 595 - margin
const WIDTH = RIGHT - LEFT;

/** Built-in PDF fonts only cover Latin text; anything else would print as garbage. */
const latin = (s: string | null | undefined) => (s ?? "").replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");

const money = (n: number) =>
  n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const dateText = (iso: string) =>
  new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

function logoPath(): string | null {
  const candidates = [
    path.join(process.cwd(), "assets", "logo.png"),
    path.join(__dirname, "..", "..", "assets", "logo.png"),
  ];
  return candidates.find((p) => existsSync(p)) ?? null;
}

/** Renders the invoice to a PDF buffer, following the layout of the client's template. */
export function renderInvoicePdf(inv: InvoiceData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `Tax Invoice ${inv.invoiceNumber}`, Author: inv.seller.tradeName } });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const text = (s: string, x: number, y: number, opts: PDFKit.Mixins.TextOptions & { font?: string; size?: number; color?: string } = {}) => {
      const { font = "Helvetica", size = 9.5, color = INK, ...rest } = opts;
      doc.font(font).fontSize(size).fillColor(color).text(latin(s), x, y, rest);
    };
    const labelValue = (label: string, value: string, x: number, y: number, width: number) => {
      doc.font("Helvetica-Bold").fontSize(9.5).fillColor(INK).text(`${label} `, x, y, { continued: true, width });
      doc.font("Helvetica").text(latin(value));
    };

    // ---- Header: logo, title, seller, invoice meta -------------------------
    const logo = logoPath();
    if (logo) doc.image(logo, 40, 22, { width: 120 });
    text("TAX INVOICE", 300, 46, { font: "Helvetica-Bold", size: 24, width: RIGHT - 300, align: "right" });

    let y = 160;
    text(inv.seller.tradeName, LEFT, y, { font: "Helvetica-Bold" });
    text(`Registered name: ${inv.seller.registeredName}`, LEFT, y + 15);
    inv.seller.addressLines.forEach((l, i) => text(l, LEFT, y + 30 + i * 13, { width: 270 }));
    const sellerNext = y + 30 + inv.seller.addressLines.length * 13 + (inv.seller.addressLines.join(" ").length > 55 ? 13 : 0);
    text(`GSTIN: ${inv.seller.gstin} | State code: ${inv.seller.stateCode}`, LEFT, sellerNext);

    labelValue("Invoice no:", inv.invoiceNumber, 320, y, 220);
    labelValue("Date:", dateText(inv.issuedAt), 320, y + 15, 220);
    labelValue("Order no:", inv.orderNumber ? String(inv.orderNumber) : inv.orderId, 320, y + 30, 220);
    labelValue("Payment status:", inv.paymentStatus, 320, y + 45, 220);

    y = Math.max(sellerNext + 24, y + 70);
    doc.moveTo(LEFT, y).lineTo(RIGHT, y).lineWidth(1.2).strokeColor(GOLD).stroke();

    // ---- Bill to / Ship to ---------------------------------------------------
    y += 16;
    const billLines = [
      inv.buyer.name,
      ...inv.buyer.addressLines,
      ...(inv.buyer.gstin ? [`GSTIN: ${inv.buyer.gstin}`] : []),
      [inv.buyer.phone, inv.buyer.email].filter(Boolean).join(" / "),
    ].filter(Boolean);
    const shipLines = [
      inv.shipTo.name,
      ...inv.shipTo.addressLines,
      `Place of supply: ${inv.placeOfSupply.stateName}${inv.placeOfSupply.stateCode ? ` (${inv.placeOfSupply.stateCode})` : ""}`,
      `Reverse charge: ${inv.reverseCharge}`,
    ];
    const boxHeight = 28 + Math.max(billLines.length, shipLines.length) * 14 + 8;
    doc.rect(LEFT - 6, y, WIDTH + 12, boxHeight).fill(BEIGE);
    text("BILL TO", LEFT + 4, y + 12, { font: "Helvetica-Bold" });
    text("SHIP TO", 300, y + 12, { font: "Helvetica-Bold" });
    billLines.forEach((l, i) => text(l, LEFT + 4, y + 28 + i * 14, { width: 215 }));
    shipLines.forEach((l, i) => text(l, 300, y + 28 + i * 14, { width: 235 }));
    y += boxHeight + 22;

    // ---- Items table -----------------------------------------------------------
    const col = { name: LEFT + 4, hsn: 262, qty: 322, rate: 372, disc: 432, taxable: 487 };
    const headerRow = () => {
      doc.rect(LEFT - 6, y, WIDTH + 12, 28).fill(BEIGE);
      doc.moveTo(LEFT - 6, y + 28).lineTo(RIGHT + 6, y + 28).lineWidth(1).strokeColor(GOLD).stroke();
      const h = (s: string, x: number, opts: object = {}) => text(s, x, y + 9, { size: 9, ...opts });
      h("Product / description", col.name);
      h("HSN", col.hsn);
      h("Qty", col.qty);
      h("Rate", col.rate);
      h("Discount", col.disc);
      h("Taxable", col.taxable);
      y += 36;
    };
    headerRow();

    for (const l of inv.lines) {
      const nameHeight = doc.font("Helvetica").fontSize(9.5).heightOfString(latin(l.name), { width: 190 });
      const rowHeight = Math.max(22, nameHeight + 10);
      if (y + rowHeight > 760) {
        doc.addPage();
        y = 50;
        headerRow();
      }
      text(l.name, col.name, y, { width: 190 });
      text(l.hsn ?? "-", col.hsn, y);
      text(String(l.qty), col.qty, y);
      text(money(l.rate), col.rate, y);
      text(money(l.discount), col.disc, y);
      text(money(l.taxable), col.taxable, y);
      y += rowHeight;
      doc.moveTo(LEFT - 6, y - 4).lineTo(RIGHT + 6, y - 4).lineWidth(0.5).strokeColor("#E4DED3").stroke();
    }

    // ---- Totals ------------------------------------------------------------------
    const t = inv.totals;
    const rows: [string, number][] = [
      ["Subtotal", t.subtotal],
      ["Discount", t.discount],
      ["Shipping / other charges", t.shipping],
      ["Total taxable value", t.taxableTotal],
    ];
    for (const g of inv.taxGroups) {
      if (inv.isInterState) rows.push([`IGST ${g.rate}% (inter-state)`, g.igst]);
      else {
        rows.push([`CGST ${g.rate / 2}% (intra-state)`, g.cgst]);
        rows.push([`SGST ${g.rate / 2}% (intra-state)`, g.sgst]);
      }
    }
    rows.push(["Round off", t.roundOff]);

    const need = rows.length * 21 + 120;
    if (y + need > 800) {
      doc.addPage();
      y = 50;
    }
    y += 10;
    const labelX = 300;
    for (const [label, value] of rows) {
      text(label, labelX, y, { width: 150 });
      text(money(value), labelX + 150, y, { width: RIGHT - labelX - 150 - 4, align: "right" });
      y += 21;
    }
    doc.rect(labelX - 8, y - 4, RIGHT - labelX + 14, 26).fill(BEIGE);
    doc.moveTo(labelX - 8, y - 4).lineTo(RIGHT + 6, y - 4).lineWidth(1).strokeColor(GOLD).stroke();
    text("GRAND TOTAL (INR)", labelX, y + 4, { size: 10 });
    text(money(t.grandTotal), labelX + 150, y + 4, { font: "Helvetica-Bold", size: 10.5, width: RIGHT - labelX - 150 - 4, align: "right" });
    y += 44;

    // ---- Footer block ----------------------------------------------------------
    labelValue("Amount in words:", inv.amountInWords, LEFT, y, WIDTH);
    y += doc.heightOfString(latin(`Amount in words: ${inv.amountInWords}`), { width: WIDTH }) + 6;
    doc.font("Helvetica-Bold").fontSize(9.5).fillColor(INK).text("Payment method: ", LEFT, y, { continued: true });
    doc.font("Helvetica").text(`${latin(inv.payment.method)}   |   `, { continued: true });
    doc.font("Helvetica-Bold").text("Transaction ID: ", { continued: true });
    doc.font("Helvetica").text(latin(inv.payment.transactionId ?? "-"));
    y += 38;

    text(`For ${inv.seller.tradeName}`, LEFT, y);
    y += 36;
    text("Thank you for shopping with Ratanmandir!", LEFT, y, { color: GOLD });
    text("This is a computer-generated invoice.", LEFT, y + 14, { color: GREY, size: 8.5 });
    if (inv.couponCode) text(`Coupon applied: ${inv.couponCode}. Prices include GST.`, LEFT, y + 27, { color: GREY, size: 8 });
    else text("Prices include GST.", LEFT, y + 27, { color: GREY, size: 8 });

    doc.end();
  });
}
