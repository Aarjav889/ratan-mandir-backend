/**
 * Loads the India Post pincode directory into the Pincode table (one row per
 * pincode, ~19,000 rows).
 *
 *   npm run import:pincodes -- <path-or-url-to-csv>
 *
 * The CSV is the "All India Pincode Directory" from data.gov.in (columns include
 * pincode, district, statename, officename). Header names are matched
 * case-insensitively. Safe to re-run: already-loaded pincodes are skipped.
 */
import { readFileSync } from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import { resolveState } from "../src/invoices/gst-states";

try {
  (process as any).loadEnvFile?.(path.resolve(__dirname, "../.env"));
} catch {
  /* env may already be set */
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const title = (s: string) =>
  s.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase()).replace(/\s+/g, " ").trim();

async function main() {
  const source = process.argv[2];
  if (!source) throw new Error("Usage: npm run import:pincodes -- <path-or-url-to-csv>");
  const text = /^https?:\/\//.test(source)
    ? await (await fetch(source)).text()
    : readFileSync(source, "utf8");

  const [header, ...rows] = parseCsv(text);
  const col = (name: string) => header.findIndex((h) => h.trim().toLowerCase() === name);
  const iPin = col("pincode"), iDistrict = col("district"), iState = col("statename") >= 0 ? col("statename") : col("state");
  if (iPin < 0 || iDistrict < 0 || iState < 0) throw new Error("CSV needs pincode, district and statename columns");

  const byPin = new Map<string, { pincode: string; city: string; district: string; state: string }>();
  for (const r of rows) {
    const pincode = (r[iPin] ?? "").trim();
    if (!/^[1-9]\d{5}$/.test(pincode) || byPin.has(pincode)) continue;
    const district = title(r[iDistrict] ?? "");
    const rawState = (r[iState] ?? "").trim();
    if (!district || !rawState) continue;
    const state = resolveState(rawState)?.name ?? title(rawState);
    byPin.set(pincode, { pincode, city: district, district, state });
  }

  const prisma = new PrismaClient();
  const all = [...byPin.values()];
  // Bulk insert (one statement per 2000 rows); existing pincodes are skipped, so re-running is safe.
  for (let i = 0; i < all.length; i += 2000) {
    await prisma.pincode.createMany({ data: all.slice(i, i + 2000), skipDuplicates: true });
    console.log(`${Math.min(i + 2000, all.length)} / ${all.length}`);
  }
  await prisma.$disconnect();
  console.log(`Imported ${all.length} pincodes.`);
}

main().catch((e) => { console.error(e); process.exit(1); });
