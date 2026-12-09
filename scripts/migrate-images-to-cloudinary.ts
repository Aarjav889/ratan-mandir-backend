/**
 * One-time migration: moves images that live in frontend/public (referenced as
 * "/images/...") to Cloudinary and rewrites the database URLs.
 *
 * Covers: ProductImage.url, HeroSlide.desktopImageUrl / mobileImageUrl,
 * CategoryBanner.desktopImageUrl / mobileImageUrl.
 *
 *   npm run migrate:images                 -> DRY RUN: lists what would happen, changes nothing
 *   npm run migrate:images -- --apply      -> uploads to Cloudinary and updates the database
 *   npm run migrate:images -- --rollback   -> puts the old "/images/..." URLs back (uses migrate-images-map.json)
 *
 * Safe to re-run: uploads use a fixed public_id with overwrite, and rows that
 * already hold an https:// URL are skipped. Local files are never deleted.
 *
 * BEFORE --apply on a live database: take a Neon backup / branch.
 */
import { existsSync, readFileSync, writeFileSync } from "fs";
import path from "path";
import { PrismaClient } from "@prisma/client";
import { v2 as cloudinary } from "cloudinary";

// Load backend/.env (Node 20.12+); ignore if unavailable — env may already be set.
try {
  (process as any).loadEnvFile?.(path.resolve(__dirname, "../.env"));
} catch {
  /* no .env file */
}

const APPLY = process.argv.includes("--apply");
const ROLLBACK = process.argv.includes("--rollback");
const MAP_FILE = path.resolve(__dirname, "../migrate-images-map.json");
// Folder that holds the storefront's public/ files (the images referenced as "/images/...").
// Point FRONTEND_PUBLIC_DIR at <frontend repo>/public.
const PUBLIC_DIR = path.resolve(process.env.FRONTEND_PUBLIC_DIR ?? path.join(__dirname, "../../ratan-mandir-frontend/public"));

const prisma = new PrismaClient();

type UrlMap = Record<string, string>; // old "/images/..." -> new https URL

function loadMap(): UrlMap {
  return existsSync(MAP_FILE) ? JSON.parse(readFileSync(MAP_FILE, "utf-8")) : {};
}

function configureCloudinary() {
  const { CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET } = process.env;
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_API_KEY || !CLOUDINARY_API_SECRET) {
    throw new Error("Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in backend/.env first.");
  }
  cloudinary.config({
    cloud_name: CLOUDINARY_CLOUD_NAME,
    api_key: CLOUDINARY_API_KEY,
    api_secret: CLOUDINARY_API_SECRET,
    secure: true,
  });
}

/** Deterministic id so re-running overwrites instead of duplicating. */
function publicIdFor(localUrl: string): string {
  const withoutExt = decodeURIComponent(localUrl).replace(/^\/images\//, "").replace(/\.[^./]+$/, "");
  return `ratan-mandir/products/${withoutExt.replace(/[^A-Za-z0-9/_-]+/g, "_")}`;
}

// Every place an image URL is stored.
const TARGETS = [
  { name: "ProductImage.url", find: () => prisma.productImage.findMany({ select: { id: true, url: true } }), field: "url", update: (id: string, url: string) => prisma.productImage.update({ where: { id }, data: { url } }) },
  { name: "HeroSlide.desktopImageUrl", find: () => prisma.heroSlide.findMany({ select: { id: true, desktopImageUrl: true } }), field: "desktopImageUrl", update: (id: string, url: string) => prisma.heroSlide.update({ where: { id }, data: { desktopImageUrl: url } }) },
  { name: "HeroSlide.mobileImageUrl", find: () => prisma.heroSlide.findMany({ select: { id: true, mobileImageUrl: true } }), field: "mobileImageUrl", update: (id: string, url: string) => prisma.heroSlide.update({ where: { id }, data: { mobileImageUrl: url } }) },
  { name: "CategoryBanner.desktopImageUrl", find: () => prisma.categoryBanner.findMany({ select: { id: true, desktopImageUrl: true } }), field: "desktopImageUrl", update: (id: string, url: string) => prisma.categoryBanner.update({ where: { id }, data: { desktopImageUrl: url } }) },
  { name: "CategoryBanner.mobileImageUrl", find: () => prisma.categoryBanner.findMany({ select: { id: true, mobileImageUrl: true } }), field: "mobileImageUrl", update: (id: string, url: string) => prisma.categoryBanner.update({ where: { id }, data: { mobileImageUrl: url } }) },
] as const;

/** Rows for a target; an empty list if its table doesn't exist yet (banner migration not applied). */
async function rowsOf(target: (typeof TARGETS)[number]): Promise<Record<string, any>[]> {
  try {
    return (await (target.find as () => Promise<any[]>)()) as Record<string, any>[];
  } catch (e: any) {
    if (e?.code === "P2021") {
      console.log(`(skipping ${target.name}: table not created yet)`);
      return [];
    }
    throw e;
  }
}

async function rollback() {
  const map = loadMap();
  const reverse = new Map(Object.entries(map).map(([oldUrl, newUrl]) => [newUrl, oldUrl]));
  if (reverse.size === 0) return console.log("Nothing to roll back (no migrate-images-map.json).");

  let restored = 0;
  for (const target of TARGETS) {
    const rows = await rowsOf(target);
    for (const row of rows) {
      const oldUrl = reverse.get(row[target.field]);
      if (oldUrl) {
        await (target.update as (id: string, url: string) => Promise<unknown>)(row.id, oldUrl);
        restored++;
      }
    }
  }
  console.log(`Rolled back ${restored} database value(s) to their local /images/... URLs.`);
}

async function migrate() {
  if (APPLY) configureCloudinary();
  const map = loadMap();
  const uploaded: UrlMap = {}; // url -> cloudinary url during this run
  const missing: string[] = [];
  let toChange = 0;
  let changed = 0;

  for (const target of TARGETS) {
    const rows = await rowsOf(target);
    for (const row of rows) {
      const current: string | null = row[target.field];
      if (!current || !current.startsWith("/images/")) continue; // empty, or already https://
      toChange++;

      const filePath = path.join(PUBLIC_DIR, decodeURIComponent(current));
      if (!existsSync(filePath)) {
        missing.push(`${target.name} ${row.id}: ${current}`);
        continue;
      }

      if (!APPLY) {
        console.log(`[dry-run] ${target.name} ${row.id}: ${current}  ->  ${publicIdFor(current)}`);
        continue;
      }

      let newUrl = uploaded[current] ?? map[current];
      if (!newUrl) {
        const result = await cloudinary.uploader.upload(filePath, {
          public_id: publicIdFor(current),
          overwrite: true,
          resource_type: "image",
        });
        newUrl = result.secure_url;
        console.log(`uploaded ${current} -> ${newUrl}`);
      }
      uploaded[current] = newUrl;
      map[current] = newUrl;
      await (target.update as (id: string, url: string) => Promise<unknown>)(row.id, newUrl);
      changed++;
      writeFileSync(MAP_FILE, JSON.stringify(map, null, 2)); // saved as we go, so a crash can still be rolled back
    }
  }

  console.log("");
  console.log(`${toChange} database value(s) point at local /images/... files.`);
  if (missing.length) {
    console.log(`${missing.length} could not be migrated because the local file is missing:`);
    missing.forEach((m) => console.log("  - " + m));
  }
  if (APPLY) {
    console.log(`Migrated ${changed}. Old -> new URL map saved to ${MAP_FILE} (use --rollback to undo).`);
  } else {
    console.log("DRY RUN only — nothing was uploaded or changed. Re-run with --apply to migrate.");
  }
}

(ROLLBACK ? rollback() : migrate())
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
