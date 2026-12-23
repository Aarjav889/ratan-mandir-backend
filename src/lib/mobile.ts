/**
 * Normalises an Indian mobile number to `+91XXXXXXXXXX`, or returns null.
 * Accepts 9876543210, 09876543210, 919876543210, +919876543210 (spaces,
 * hyphens and brackets are ignored). Keep in sync with the frontend copy.
 */
export function normalizeMobile(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const cleaned = input.replace(/[\s\-()]/g, "");
  const m = /^(?:\+?91|0)?(\d{10})$/.exec(cleaned);
  if (!m || !/^[6-9]\d{9}$/.test(m[1])) return null;
  return `+91${m[1]}`;
}
