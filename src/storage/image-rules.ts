import { HttpException } from "@nestjs/common";
import { imageSize } from "image-size";

/**
 * Upload rules per kind of image. KEEP IN SYNC with frontend/src/lib/imageRules.ts
 * (the browser checks the same table first for instant feedback; this file is
 * the one that is actually enforced).
 */
export type ImageKind =
  | "product"
  | "hero-desktop"
  | "hero-mobile"
  | "category-desktop"
  | "category-mobile";

export interface ImageRule {
  label: string;
  recommended: { width: number; height: number };
  minWidth: number;
  minHeight: number;
  maxBytes: number;
}

const MB = 1024 * 1024;

export const IMAGE_RULES: Record<ImageKind, ImageRule> = {
  product: { label: "Product image", recommended: { width: 1200, height: 1200 }, minWidth: 600, minHeight: 600, maxBytes: 5 * MB },
  "hero-desktop": { label: "Hero desktop image", recommended: { width: 1920, height: 800 }, minWidth: 1280, minHeight: 0, maxBytes: 5 * MB },
  "hero-mobile": { label: "Hero mobile image", recommended: { width: 1080, height: 1350 }, minWidth: 720, minHeight: 0, maxBytes: 5 * MB },
  "category-desktop": { label: "Category desktop image", recommended: { width: 1920, height: 400 }, minWidth: 1280, minHeight: 0, maxBytes: 5 * MB },
  "category-mobile": { label: "Category mobile image", recommended: { width: 1080, height: 540 }, minWidth: 720, minHeight: 0, maxBytes: 5 * MB },
};

// What we accept, decided from the file's real bytes (never its name or the
// browser-reported type, both of which can be wrong or spoofed).
const ALLOWED_FORMATS = ["jpg", "png", "webp"];
export const MAX_SIDE_PX = 8000;
/** Largest limit of any kind — used as the multer cap so huge bodies aren't buffered. */
export const MAX_UPLOAD_BYTES = Math.max(...Object.values(IMAGE_RULES).map((r) => r.maxBytes));

export function resolveKind(raw: unknown): ImageKind {
  return typeof raw === "string" && raw in IMAGE_RULES ? (raw as ImageKind) : "product";
}

export interface ValidatedImage {
  width: number;
  height: number;
  format: string;
}

/** Throws an HttpException with a clear, admin-friendly message if the file is not allowed. */
export function validateImage(buffer: Buffer, kind: ImageKind): ValidatedImage {
  const rule = IMAGE_RULES[kind];
  const fail = (message: string, status = 400): never => {
    throw new HttpException({ error: message }, status);
  };

  if (buffer.length === 0) fail("The file is empty.");
  if (buffer.length > rule.maxBytes) {
    fail(`${rule.label} must be ${rule.maxBytes / MB} MB or smaller (this file is ${(buffer.length / MB).toFixed(1)} MB).`);
  }

  let info: { width?: number; height?: number; type?: string };
  try {
    info = imageSize(buffer);
  } catch {
    return fail("This file isn't a readable image. Please upload a JPG, PNG or WebP picture.", 415);
  }

  const format = info.type ?? "unknown";
  if (!ALLOWED_FORMATS.includes(format)) {
    fail(`.${format} files aren't allowed. Please upload a JPG, PNG or WebP picture.`, 415);
  }

  const width = info.width ?? 0;
  const height = info.height ?? 0;
  if (!width || !height) fail("Could not read the picture's size. The file may be damaged.");
  if (width > MAX_SIDE_PX || height > MAX_SIDE_PX) {
    fail(`The picture is ${width} × ${height} px — the longest side can be at most ${MAX_SIDE_PX} px.`);
  }
  if (width < rule.minWidth || height < rule.minHeight) {
    const need = rule.minHeight ? `${rule.minWidth} × ${rule.minHeight}` : `${rule.minWidth} px wide`;
    fail(
      `The picture is ${width} × ${height} px, which is too small for a ${rule.label.toLowerCase()} (minimum ${need}; recommended ${rule.recommended.width} × ${rule.recommended.height}).`
    );
  }

  return { width, height, format };
}
