import {
  Body,
  Controller,
  Delete,
  Get,
  HttpException,
  Param,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { CategoryType } from "@prisma/client";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { nonBlankImages, slugify } from "../lib/format";
import { PURPOSE_SLUGS } from "../lib/purposes";
import { ImageStorageService } from "../storage/image-storage.service";
import { MAX_UPLOAD_BYTES, resolveKind, validateImage } from "../storage/image-rules";


// For GST invoices: HSN is 4-8 digits (blank clears it); gstRate is the % included in the price.
const hsnCode = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().regex(/^\d{4,8}$/, "HSN code must be 4 to 8 digits").nullable()
);
const howToWear = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(2000).nullable()
);
const gstRate = z.number().min(0).max(28);
const longText = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(4000).nullable()
);
const optionalUrl = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? null : v),
  z.string().trim().max(1000).nullable()
);
const seeks = z.array(z.enum(PURPOSE_SLUGS));

const variantInput = z.object({
  label: z.string().min(1),
  priceOverride: z.number().positive().nullable().optional(),
  stock: z.number().int().min(0),
});

const createSchema = z.object({
  name: z.string().min(3),
  slug: z
    .string()
    .min(3)
    .regex(/^[a-z0-9-]+$/, "Slug may only contain lowercase letters, numbers and hyphens")
    .optional(),
  description: z.string().min(10),
  categoryType: z.nativeEnum(CategoryType).refine((c) => c !== "GEMSTONE", "Gemstones are no longer sold"),
  customCategoryId: z.string().min(1).nullable().optional(),
  subCategoryId: z.string().min(1).nullable().optional(),
  basePrice: z.number().positive(),
  mrp: z.number().positive().nullable().optional(),
  origin: z.string().optional(),
  badge: z.string().optional(),
  isBestseller: z.boolean().optional(),
  isActive: z.boolean().optional(),
  hsnCode: hsnCode.optional(),
  howToWear: howToWear.optional(),
  gstRate: gstRate.optional(),
  benefits: longText.optional(),
  certificateInfo: longText.optional(),
  certificateImageUrl: optionalUrl.optional(),
  isCertified: z.boolean().optional(),
  seeks: seeks.optional(),
  images: z
    .array(z.object({ url: z.string().trim().min(1), altText: z.string().min(1) }))
    .min(1, "At least one image is required"),
  variants: z.array(variantInput).min(1, "At least one variant is required"),
});

const updateSchema = z.object({
  name: z.string().min(3).optional(),
  description: z.string().min(10).optional(),
  categoryType: z.nativeEnum(CategoryType).refine((c) => c !== "GEMSTONE", "Gemstones are no longer sold").optional(),
  customCategoryId: z.string().min(1).nullable().optional(),
  subCategoryId: z.string().min(1).nullable().optional(),
  basePrice: z.number().positive().optional(),
  mrp: z.number().positive().nullable().optional(),
  origin: z.string().nullable().optional(),
  badge: z.string().nullable().optional(),
  isBestseller: z.boolean().optional(),
  isActive: z.boolean().optional(),
  hsnCode: hsnCode.optional(),
  howToWear: howToWear.optional(),
  gstRate: gstRate.optional(),
  benefits: longText.optional(),
  certificateInfo: longText.optional(),
  certificateImageUrl: optionalUrl.optional(),
  isCertified: z.boolean().optional(),
  seeks: seeks.optional(),
  // Full replace — safe because ProductImage has no other FK pointing at it.
  images: z.array(z.object({ url: z.string().trim().min(1), altText: z.string().min(1) })).min(1).optional(),
  // Append-only. Existing variants are edited via /api/admin/variants/:id —
  // they may already be referenced by past OrderItems.
  newVariants: z.array(variantInput).optional(),
});

const variantPatchSchema = z.object({
  stock: z.number().int().min(0).optional(),
  priceOverride: z.number().nonnegative().nullable().optional(),
});

const invalidProduct = (e: z.ZodError) => ({
  status: 400,
  body: { error: "Invalid product details", details: e.flatten() },
});

const withCleanImages = <T extends { images: { url: string }[] }>(p: T): T => ({ ...p, images: nonBlankImages(p.images) });

@Controller("admin")
@UseGuards(AdminGuard)
export class AdminProductsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ImageStorageService
  ) {}

  /** Resolves the custom/sub category ids for a CUSTOM product (400 if invalid); null/null for any other type. */
  private async resolveCustom(categoryType: CategoryType, customCategoryId?: string | null, subCategoryId?: string | null) {
    if (categoryType !== "CUSTOM") return { customCategoryId: null, subCategoryId: null };
    const bad = (error: string) => new HttpException({ error }, 400);
    if (!customCategoryId) throw bad("Choose a custom category for this product");
    if (!(await this.prisma.customCategory.findUnique({ where: { id: customCategoryId } }))) throw bad("Custom category not found");
    if (subCategoryId) {
      const sub = await this.prisma.subCategory.findUnique({ where: { id: subCategoryId } });
      if (!sub || sub.categoryId !== customCategoryId) throw bad("Sub-category does not belong to that category");
    }
    return { customCategoryId, subCategoryId: subCategoryId ?? null };
  }

  @Get("products")
  async list() {
    // Admin sees every product, active or not.
    const products = await this.prisma.product.findMany({
      include: { variants: true, images: { orderBy: { position: "asc" } } },
      orderBy: [{ categoryType: "asc" }, { name: "asc" }],
    });
    return { products: products.map(withCleanImages) };
  }

  @Post("products")
  async create(@Body() body: unknown) {
    const data = parseOrThrow(createSchema, body, invalidProduct);
    const { name, description, categoryType, basePrice, mrp, origin, badge, isBestseller, isActive, images, variants } =
      data;
    const { hsnCode: hsn, gstRate: rate, howToWear: wear } = data;
    const custom = await this.resolveCustom(categoryType, data.customCategoryId, data.subCategoryId);

    const baseSlug = data.slug ?? slugify(name);
    let slug = baseSlug;
    let suffix = 2;
    while (await this.prisma.product.findUnique({ where: { slug } })) {
      slug = `${baseSlug}-${suffix}`;
      suffix += 1;
    }

    const product = await this.prisma.product.create({
      data: {
        slug,
        name,
        description,
        categoryType,
        ...custom,
        basePrice,
        mrp: mrp ?? null,
        origin,
        badge,
        isBestseller: isBestseller ?? false,
        isActive: isActive ?? true,
        hsnCode: hsn ?? null,
        howToWear: wear ?? null,
        benefits: data.benefits ?? null,
        certificateInfo: data.certificateInfo ?? null,
        certificateImageUrl: data.certificateImageUrl ?? null,
        isCertified: data.isCertified ?? true,
        seeks: data.seeks ?? [],
        ...(rate !== undefined && { gstRate: rate }),
        images: { create: images.map((img, i) => ({ ...img, position: i })) },
        variants: { create: variants },
      },
      include: { images: true, variants: true },
    });
    return { product: withCleanImages(product) };
  }

  @Get("products/:id")
  async get(@Param("id") id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { images: { orderBy: { position: "asc" } }, variants: true },
    });
    if (!product) throw notFound("Product");
    return { product: withCleanImages(product) };
  }

  @Patch("products/:id")
  async update(@Param("id") id: string, @Body() body: unknown) {
    const parsed = parseOrThrow(updateSchema, body, invalidProduct);

    const existing = await this.prisma.product.findUnique({ where: { id } });
    if (!existing) throw notFound("Product");

    const { images, newVariants, customCategoryId, subCategoryId, ...fields } = parsed;

    // Recompute the custom ids whenever the category type or either id is touched.
    let customData: { customCategoryId: string | null; subCategoryId: string | null } | undefined;
    if (fields.categoryType !== undefined || customCategoryId !== undefined || subCategoryId !== undefined) {
      const type = fields.categoryType ?? existing.categoryType;
      const keepingCustom = type === "CUSTOM" && existing.categoryType === "CUSTOM";
      const catId = customCategoryId !== undefined ? customCategoryId : keepingCustom ? existing.customCategoryId : null;
      // Changing the category without naming a sub-category clears the old one.
      const subId = subCategoryId !== undefined ? subCategoryId : keepingCustom && catId === existing.customCategoryId ? existing.subCategoryId : null;
      customData = await this.resolveCustom(type, catId, subId);
    }

    const product = await this.prisma.$transaction(async (tx) => {
      if (images) {
        await tx.productImage.deleteMany({ where: { productId: id } });
      }
      return tx.product.update({
        where: { id },
        data: {
          ...fields,
          ...customData,
          ...(images && { images: { create: images.map((img, i) => ({ ...img, position: i })) } }),
          ...(newVariants && newVariants.length > 0 && { variants: { create: newVariants } }),
        },
        include: { images: { orderBy: { position: "asc" } }, variants: true },
      });
    });
    return { product: withCleanImages(product) };
  }

  @Patch("variants/:id")
  async patchVariant(@Param("id") id: string, @Body() body: unknown) {
    const data = parseOrThrow(variantPatchSchema, body, (e) => ({
      status: 400,
      body: { error: "Invalid payload", details: e.flatten() },
    }));
    try {
      const variant = await this.prisma.productVariant.update({ where: { id }, data });
      return { variant };
    } catch {
      throw notFound("Variant");
    }
  }

  // Only deletable if no past order ever referenced it — otherwise
  // OrderItem.variantId would dangle. Set stock to 0 instead.
  @Delete("variants/:id")
  async deleteVariant(@Param("id") id: string) {
    const variant = await this.prisma.productVariant.findUnique({ where: { id } });
    if (!variant) throw notFound("Variant");

    const orderItemCount = await this.prisma.orderItem.count({ where: { variantId: id } });
    if (orderItemCount > 0) {
      throw new HttpException(
        { error: "This variant is part of a past order and can't be removed — set its stock to 0 instead." },
        409
      );
    }

    const siblingCount = await this.prisma.productVariant.count({ where: { productId: variant.productId } });
    if (siblingCount <= 1) {
      throw new HttpException(
        { error: "A product needs at least one variant — add another before removing this one." },
        409
      );
    }

    try {
      await this.prisma.productVariant.delete({ where: { id } });
      return { ok: true };
    } catch {
      throw notFound("Variant");
    }
  }

  // Backs the image pickers in the admin (products, banners). Stores via
  // Cloudinary or Vercel Blob (see ImageStorageService). Pasting an
  // already-hosted image URL still works without any storage configured.
  @Post("upload")
  @UseInterceptors(FileInterceptor("file", { limits: { fileSize: MAX_UPLOAD_BYTES + 1024 * 1024 } }))
  async upload(
    @UploadedFile() file?: Express.Multer.File,
    @Body("folder") folder?: string,
    @Body("kind") kindRaw?: string
  ) {
    if (!file) throw new HttpException({ error: "No file provided" }, 400);

    // Validate the real bytes first (type, size, dimensions) so the admin gets a
    // precise message even when storage isn't configured yet.
    const kind = resolveKind(kindRaw);
    const { width, height } = validateImage(file.buffer, kind);

    const safeFolder = folder && /^[a-z-]+$/.test(folder) ? folder : "products";
    // Throws the 503 "upload isn't set up" error if no storage is configured.
    const url = await this.storage.upload(file, safeFolder);
    return { url, width, height };
  }
}
