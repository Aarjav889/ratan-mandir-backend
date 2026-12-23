import type { CategoryStatus, CategoryType } from "@prisma/client";
import type { PrismaService } from "../prisma/prisma.service";

// Where the admin's Categories page decides what shoppers can see and buy.
//  LIVE         -> shown and purchasable (also the default when no row exists)
//  COMING_SOON  -> category listed with a tag, but its products can't be browsed or bought
//  INACTIVE     -> hidden everywhere
// GEMSTONE is a legacy type that is never shown.
const CACHE_MS = 10_000;
let cache: { at: number; statuses: Map<CategoryType, CategoryStatus> } | null = null;

export function clearCategoryVisibilityCache() {
  cache = null;
}

async function statuses(prisma: PrismaService) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.statuses;
  const rows = await prisma.categoryConfig.findMany({ select: { type: true, status: true } });
  const map = new Map<CategoryType, CategoryStatus>(rows.map((r) => [r.type, r.status]));
  cache = { at: Date.now(), statuses: map };
  return map;
}

/** Category types whose products must not appear on the storefront or be bought. */
export async function unavailableCategoryTypes(prisma: PrismaService): Promise<CategoryType[]> {
  const map = await statuses(prisma);
  const blocked: CategoryType[] = ["GEMSTONE"];
  for (const [type, status] of map) if (status !== "LIVE" && type !== "GEMSTONE") blocked.push(type);
  return blocked;
}

/** Status per category type for the storefront navigation (missing = LIVE). */
export async function categoryStatusMap(prisma: PrismaService): Promise<Map<CategoryType, CategoryStatus>> {
  return statuses(prisma);
}
