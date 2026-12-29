/** Formats a number (or Decimal-like string) as an INR currency string, e.g. "₹1,499". */
export function formatInr(amount: number | string): string {
  const value = typeof amount === "string" ? parseFloat(amount) : amount;
  if (Number.isNaN(value)) return "₹0";
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(value);
}

/** Slugifies a product name into a URL-safe slug, e.g. "Om Bracelet — Silver" -> "om-bracelet-silver". */
export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Image url -> trimmed string, or null when missing/blank. */
export function cleanImageUrl(url: string | null | undefined): string | null {
  const v = typeof url === "string" ? url.trim() : "";
  return v === "" ? null : v;
}

/** Drops product images whose url is blank (so the frontend never sees ""), keeping order. */
export function nonBlankImages<T extends { url: string }>(images: T[]): T[] {
  return images.filter((i) => cleanImageUrl(i.url) !== null).map((i) => ({ ...i, url: i.url.trim() }));
}

/** First usable image url of a product's images, or null. */
export function firstImageUrl(images: { url: string }[]): string | null {
  for (const i of images) {
    const u = cleanImageUrl(i.url);
    if (u) return u;
  }
  return null;
}
