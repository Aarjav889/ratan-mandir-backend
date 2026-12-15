import type { InvoiceLine, InvoiceTotals, TaxGroup } from "./invoice-calc";

/** Everything printed on an invoice. Stored as JSON when the invoice is issued, so it never changes afterwards. */
export interface InvoiceData {
  invoiceNumber: string;
  issuedAt: string; // ISO
  orderId: string;
  orderNumber?: number; // absent on invoices issued before order numbers existed
  paymentStatus: string;
  seller: {
    tradeName: string;
    registeredName: string;
    addressLines: string[];
    gstin: string;
    stateName: string;
    stateCode: string;
  };
  buyer: {
    name: string;
    addressLines: string[];
    gstin: string | null;
    phone: string | null;
    email: string | null;
  };
  shipTo: {
    name: string;
    addressLines: string[];
  };
  placeOfSupply: { stateName: string; stateCode: string | null };
  isInterState: boolean;
  reverseCharge: "Yes" | "No";
  lines: InvoiceLine[];
  taxGroups: TaxGroup[];
  totals: InvoiceTotals;
  amountInWords: string;
  payment: { method: string; transactionId: string | null };
  couponCode: string | null;
}
