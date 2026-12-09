/** GST state / UT codes. */
const STATES: [string, string][] = [
  ["01", "Jammu and Kashmir"], ["02", "Himachal Pradesh"], ["03", "Punjab"], ["04", "Chandigarh"],
  ["05", "Uttarakhand"], ["06", "Haryana"], ["07", "Delhi"], ["08", "Rajasthan"], ["09", "Uttar Pradesh"],
  ["10", "Bihar"], ["11", "Sikkim"], ["12", "Arunachal Pradesh"], ["13", "Nagaland"], ["14", "Manipur"],
  ["15", "Mizoram"], ["16", "Tripura"], ["17", "Meghalaya"], ["18", "Assam"], ["19", "West Bengal"],
  ["20", "Jharkhand"], ["21", "Odisha"], ["22", "Chhattisgarh"], ["23", "Madhya Pradesh"], ["24", "Gujarat"],
  ["26", "Dadra and Nagar Haveli and Daman and Diu"], ["27", "Maharashtra"], ["29", "Karnataka"], ["30", "Goa"],
  ["31", "Lakshadweep"], ["32", "Kerala"], ["33", "Tamil Nadu"], ["34", "Puducherry"],
  ["35", "Andaman and Nicobar Islands"], ["36", "Telangana"], ["37", "Andhra Pradesh"], ["38", "Ladakh"],
];

const ALIASES: Record<string, string> = {
  mp: "23", "m p": "23", orissa: "21", uttaranchal: "05", pondicherry: "34", chattisgarh: "22",
  "new delhi": "07", "delhi ncr": "07", "nct of delhi": "07", up: "09", "j and k": "01", jk: "01",
  "dadra and nagar haveli": "26", "daman and diu": "26", "andaman and nicobar": "35", tn: "33",
  mh: "27", gj: "24", rj: "08", wb: "19", ka: "29", kl: "32", ap: "37", ts: "36", hr: "06", pb: "03", br: "10",
};

function normalise(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const BY_NAME = new Map(STATES.map(([code, name]) => [normalise(name), { code, name }]));
const BY_CODE = new Map(STATES.map(([code, name]) => [code, { code, name }]));

/** Resolves free text like "madhya pradesh", "M.P." or "Orissa" to a GST state; null if unknown. */
export function resolveState(raw: string | null | undefined): { code: string; name: string } | null {
  if (!raw) return null;
  const key = normalise(raw);
  if (BY_NAME.has(key)) return BY_NAME.get(key)!;
  const alias = ALIASES[key];
  if (alias) return BY_CODE.get(alias) ?? null;
  return null;
}
