import { Body, Controller, Delete, Get, HttpCode, HttpException, Param, Patch, Post, Put, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { BannersService, CATEGORY_BANNER_SLUGS } from "./banners.service";

// Images: an absolute https URL (Cloudinary etc.) or a path on the site itself.
const imageUrl = z
  .string()
  .trim()
  .refine((v) => v.startsWith("https://") || v.startsWith("/"), "Image must be an https:// URL or start with /");
const href = z
  .string()
  .trim()
  .refine((v) => v.startsWith("https://") || v.startsWith("/"), "Link must start with / or https://");
// "" from a cleared form field means "not set".
const optional = (schema: z.ZodType<string>) =>
  z.preprocess((v) => (v === "" || v === undefined ? null : v), schema.nullable()).optional();

const heroSchema = z.object({
  isActive: z.boolean().optional(),
  desktopImageUrl: optional(imageUrl),
  mobileImageUrl: optional(imageUrl),
  altText: z.string().max(200).optional(),
  theme: z.enum(["LIGHT", "DARK"]).optional(),
  textAlign: z.enum(["LEFT", "CENTER", "RIGHT"]).optional(),
  eyebrow: optional(z.string().trim().max(80)),
  // Optional: banners made of a finished picture carry their own text.
  heading: z.string().trim().max(140).optional(),
  subtext: optional(z.string().trim().max(400)),
  primaryLabel: optional(z.string().trim().max(40)),
  primaryHref: optional(href),
  secondaryLabel: optional(z.string().trim().max(40)),
  secondaryHref: optional(href),
});
const heroUpdateSchema = heroSchema.partial();

const reorderSchema = z.object({ ids: z.array(z.string().min(1)).min(1) });

const categorySchema = z.object({
  isActive: z.boolean().optional(),
  desktopImageUrl: imageUrl,
  mobileImageUrl: imageUrl,
  altText: z.string().max(200).optional(),
  heading: optional(z.string().trim().max(120)),
  subtext: optional(z.string().trim().max(300)),
  linkHref: optional(href),
});

const announcementSchema = z.object({
  enabled: z.boolean(),
  messages: z.array(z.string().trim().min(1).max(120)).max(5),
});

const invalid = (what: string) => (e: z.ZodError) => ({
  status: 400,
  body: { error: `Invalid ${what}`, details: e.flatten() },
});

@Controller()
export class BannersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly banners: BannersService
  ) {}

  // ------------------------------------------------------------- public ----

  @Get("banners/hero")
  async hero() {
    return { slides: await this.banners.activeHeroSlides() };
  }

  @Get("banners/category/:slug")
  async category(@Param("slug") slug: string) {
    return { banner: await this.banners.activeCategoryBanner(slug) };
  }

  @Get("banners/announcement")
  announcement() {
    return this.banners.getAnnouncement();
  }

  // -------------------------------------------------------------- admin ----

  @Get("admin/hero-slides")
  @UseGuards(AdminGuard)
  async listSlides() {
    return { slides: await this.banners.allHeroSlides() };
  }

  @Post("admin/hero-slides")
  @UseGuards(AdminGuard)
  async createSlide(@Body() body: unknown) {
    const data = parseOrThrow(heroSchema, body, invalid("slide"));
    if (!data.desktopImageUrl && !data.mobileImageUrl && !data.heading) {
      throw new HttpException({ error: "Please add a desktop or a mobile image." }, 400);
    }
    await this.assertSlideLimit(data.isActive ?? true);
    const last = await this.prisma.heroSlide.aggregate({ _max: { position: true } });
    const slide = await this.prisma.heroSlide.create({
      data: { ...data, heading: data.heading ?? "", position: (last._max.position ?? -1) + 1 },
    });
    return { slide };
  }

  // Declared before ":id" so "reorder" isn't read as an id.
  @Post("admin/hero-slides/reorder")
  @HttpCode(200)
  @UseGuards(AdminGuard)
  async reorder(@Body() body: unknown) {
    const { ids } = parseOrThrow(reorderSchema, body, invalid("order"));
    await this.prisma.$transaction(
      ids.map((id, position) => this.prisma.heroSlide.update({ where: { id }, data: { position } }))
    );
    return { slides: await this.banners.allHeroSlides() };
  }

  @Get("admin/hero-slides/:id")
  @UseGuards(AdminGuard)
  async getSlide(@Param("id") id: string) {
    const slide = await this.prisma.heroSlide.findUnique({ where: { id } });
    if (!slide) throw notFound("Slide");
    return { slide };
  }

  @Patch("admin/hero-slides/:id")
  @UseGuards(AdminGuard)
  async updateSlide(@Param("id") id: string, @Body() body: unknown) {
    const data = parseOrThrow(heroUpdateSchema, body, invalid("slide"));
    const existing = await this.prisma.heroSlide.findUnique({ where: { id } });
    if (!existing) throw notFound("Slide");
    if (data.isActive === true && !existing.isActive) await this.assertSlideLimit(true);
    const slide = await this.prisma.heroSlide.update({ where: { id }, data });
    return { slide };
  }

  @Delete("admin/hero-slides/:id")
  @UseGuards(AdminGuard)
  async deleteSlide(@Param("id") id: string) {
    try {
      await this.prisma.heroSlide.delete({ where: { id } });
      return { ok: true };
    } catch {
      throw notFound("Slide");
    }
  }

  @Get("admin/category-banners")
  @UseGuards(AdminGuard)
  async listCategoryBanners() {
    return {
      slugs: CATEGORY_BANNER_SLUGS,
      banners: await this.prisma.categoryBanner.findMany(),
    };
  }

  @Put("admin/category-banners/:slug")
  @UseGuards(AdminGuard)
  async saveCategoryBanner(@Param("slug") slug: string, @Body() body: unknown) {
    this.assertCategorySlug(slug);
    const data = parseOrThrow(categorySchema, body, invalid("banner"));
    const banner = await this.prisma.categoryBanner.upsert({
      where: { categorySlug: slug },
      update: data,
      create: { ...data, categorySlug: slug },
    });
    return { banner };
  }

  @Delete("admin/category-banners/:slug")
  @UseGuards(AdminGuard)
  async deleteCategoryBanner(@Param("slug") slug: string) {
    this.assertCategorySlug(slug);
    await this.prisma.categoryBanner.deleteMany({ where: { categorySlug: slug } });
    return { ok: true };
  }

  @Get("admin/announcement")
  @UseGuards(AdminGuard)
  adminAnnouncement() {
    return this.banners.getAnnouncement();
  }

  @Put("admin/announcement")
  @UseGuards(AdminGuard)
  async saveAnnouncement(@Body() body: unknown) {
    const data = parseOrThrow(announcementSchema, body, invalid("announcement"));
    return this.banners.setAnnouncement(data);
  }

  // ------------------------------------------------------------ helpers ----

  private assertCategorySlug(slug: string) {
    if (!(CATEGORY_BANNER_SLUGS as readonly string[]).includes(slug)) throw notFound("Category");
  }

  private async assertSlideLimit(willBeActive: boolean) {
    if (!willBeActive) return;
    const active = await this.prisma.heroSlide.count({ where: { isActive: true } });
    if (active >= 8) {
      throw new HttpException({ error: "At most 8 slides can be active at once. Hide one first." }, 409);
    }
  }
}
