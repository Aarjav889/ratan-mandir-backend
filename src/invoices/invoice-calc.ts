/**
 * GST invoice maths. Prices in the shop are GST-INCLUSIVE, so each line's
 * taxable value is worked out backwards: taxable = price / (1 + rate).
 * Everything is done in whole paise (integers) to avoid floating-point drift.
 */

export interface LineInput {
  name: string;
  hsn: string | null;
  qty: number;
  /** GST-inclusive unit price in rupees (what the customer paid). */
  unitPrice: number;
  /** GST percentage contained in the price, e.g. 3. */
  gstRate: number;
}

export interface InvoiceLine {
  name: string;
  hsn: string | null;
  qty: number;
  gstRate: number;
  rate: number; // unit price excl. GST, before discount
  discount: number; // discount excl. GST
  taxable: number;
  tax: number;
  total: number; // taxable + tax (GST-inclusive, after discount)
}

export interface TaxGroup {
  rate: number;
  taxable: number;
  cgst: number;
  sgst: number;
  igst: number;
}

export interface InvoiceTotals {
  subtotal: number; // sum of rate*qty (excl. GST, before discount)
  discount: number; // excl. GST
  shipping: number;
  taxableTotal: number;
  taxTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  roundOff: number;
  grandTotal: number;
}

export interface InvoiceComputation {
  lines: InvoiceLine[];
  taxGroups: TaxGroup[];
  totals: InvoiceTotals;
}

const toPaise = (rupees: number) => Math.round(rupees * 100);
const rs = (paise: number) => paise / 100;

export function computeInvoice(input: {
  lines: LineInput[];
  /** Total coupon discount in rupees (GST-inclusive, as applied at checkout). */
  discountTotal: number;
  isInterState: boolean;
}): InvoiceComputation {
  const { lines, isInterState } = input;

  const gross = lines.map((l) => toPaise(l.unitPrice) * l.qty);
  const grossSum = gross.reduce((a, b) => a + b, 0);
  const discountPaise = Math.min(toPaise(input.discountTotal), grossSum);

  // Spread the discount over lines in proportion to their value; the last line
  // absorbs the leftover paise so the parts add up exactly.
  const alloc = gross.map((g) => (grossSum > 0 ? Math.floor((discountPaise * g) / grossSum) : 0));
  const leftover = discountPaise - alloc.reduce((a, b) => a + b, 0);
  if (alloc.length > 0) alloc[alloc.length - 1] += leftover;

  const outLines: InvoiceLine[] = lines.map((l, i) => {
    const net = gross[i] - alloc[i]; // GST-inclusive, after discount
    const taxable = Math.round((net * 100) / (100 + l.gstRate));
    const tax = net - taxable;
    const discExcl = alloc[i] > 0 ? Math.round((alloc[i] * 100) / (100 + l.gstRate)) : 0;
    return {
      name: l.name,
      hsn: l.hsn,
      qty: l.qty,
      gstRate: l.gstRate,
      rate: rs(Math.round((taxable + discExcl) / l.qty)),
      discount: rs(discExcl),
      taxable: rs(taxable),
      tax: rs(tax),
      total: rs(net),
    };
  });

  // Group tax by GST rate (a basket can mix rates).
  const groupsMap = new Map<number, { taxable: number; tax: number }>();
  for (const l of outLines) {
    const g = groupsMap.get(l.gstRate) ?? { taxable: 0, tax: 0 };
    g.taxable += toPaise(l.taxable);
    g.tax += toPaise(l.tax);
    groupsMap.set(l.gstRate, g);
  }
  const taxGroups: TaxGroup[] = [...groupsMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, g]) => {
      if (isInterState) return { rate, taxable: rs(g.taxable), cgst: 0, sgst: 0, igst: rs(g.tax) };
      const cgst = Math.floor(g.tax / 2);
      return { rate, taxable: rs(g.taxable), cgst: rs(cgst), sgst: rs(g.tax - cgst), igst: 0 };
    });

  const sum = (f: (g: TaxGroup) => number) => toPaise(taxGroups.reduce((a, g) => a + f(g), 0));
  const taxableTotal = outLines.reduce((a, l) => a + toPaise(l.taxable), 0);
  const cgstTotal = sum((g) => g.cgst);
  const sgstTotal = sum((g) => g.sgst);
  const igstTotal = sum((g) => g.igst);
  const taxTotal = cgstTotal + sgstTotal + igstTotal;
  const shipping = 0; // the shop has no separate shipping charge today

  const beforeRound = taxableTotal + taxTotal + shipping;
  const grand = Math.round(beforeRound / 100) * 100;

  return {
    lines: outLines,
    taxGroups,
    totals: {
      subtotal: rs(outLines.reduce((a, l) => a + toPaise(l.rate) * l.qty, 0)),
      discount: rs(outLines.reduce((a, l) => a + toPaise(l.discount), 0)),
      shipping: rs(shipping),
      taxableTotal: rs(taxableTotal),
      taxTotal: rs(taxTotal),
      cgstTotal: rs(cgstTotal),
      sgstTotal: rs(sgstTotal),
      igstTotal: rs(igstTotal),
      roundOff: rs(grand - beforeRound),
      grandTotal: rs(grand),
    },
  };
}

// ----------------------------------------------------------- amount in words

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function below1000(n: number): string {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? ` ${ONES[n % 10]}` : ""));
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(" ");
}

/** 1234.5 -> "Rupees One Thousand Two Hundred Thirty Four and Fifty Paise Only" (Indian grouping). */
export function amountInWords(amount: number): string {
  const paise = Math.round(amount * 100);
  const rupees = Math.floor(paise / 100);
  const p = paise % 100;

  const words: string[] = [];
  let n = rupees;
  const crore = Math.floor(n / 10000000);
  n %= 10000000;
  const lakh = Math.floor(n / 100000);
  n %= 100000;
  const thousand = Math.floor(n / 1000);
  n %= 1000;
  if (crore) words.push(`${below1000(crore)} Crore`);
  if (lakh) words.push(`${below1000(lakh)} Lakh`);
  if (thousand) words.push(`${below1000(thousand)} Thousand`);
  if (n) words.push(below1000(n));

  let out = `Rupees ${words.length ? words.join(" ") : "Zero"}`;
  if (p) out += ` and ${below1000(p)} Paise`;
  return `${out} Only`;
}
