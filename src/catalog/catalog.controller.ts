import { Controller, Get, Param, Query } from "@nestjs/common";
import { notFound } from "../common/zod";
import { CatalogService } from "./catalog.service";

const MAX_MUKHI = 18;

@Controller()
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  // ---- Endpoints that existed before the split (same paths) ----

  @Get("search/suggestions")
  suggestions(@Query("q") q?: string) {
    return this.catalog.suggestions(q ?? "");
  }

  @Get("mega-menu-preview")
  megaMenuPreview() {
    return this.catalog.megaMenuPreview();
  }

  // ---- Read endpoints that replace direct Prisma access in pages ----

  @Get("catalog/category-status")
  categoryStatus() {
    return this.catalog.categoryStatuses();
  }

  @Get("catalog/home")
  home() {
    return this.catalog.home();
  }

  @Get("catalog/products/:slug")
  async product(@Param("slug") slug: string) {
    const data = await this.catalog.product(slug);
    if (!data) throw notFound("Product");
    return data;
  }

  @Get("catalog/search")
  search(@Query("q") q?: string) {
    return this.catalog.search(q ?? "");
  }

  @Get("catalog/rudraksha")
  rudraksha(@Query("seek") seek?: string) {
    return this.catalog.rudraksha(seek);
  }

  @Get("catalog/rudraksha/mukhi")
  mukhiPicker() {
    return this.catalog.mukhiPicker();
  }

  @Get("catalog/rudraksha/varieties/:slug")
  async rudrakshaVariety(@Param("slug") slug: string, @Query("seek") seek?: string) {
    const data = await this.catalog.rudrakshaVariety(slug, seek);
    if (!data) throw notFound("Variety");
    return data;
  }

  @Get("catalog/mukhi/:n")
  async mukhi(@Param("n") n: string, @Query("seek") seek?: string) {
    const mukhiNumber = parseInt(n, 10);
    if (Number.isNaN(mukhiNumber) || mukhiNumber < 1 || mukhiNumber > MAX_MUKHI) throw notFound("Mukhi");
    return this.catalog.mukhi(mukhiNumber, seek);
  }

  @Get("catalog/categories/:category")
  async categoryLanding(@Param("category") category: string, @Query("seek") seek?: string) {
    const data = await this.catalog.categoryLanding(category, seek);
    if (!data) throw notFound("Category");
    return data;
  }

  @Get("catalog/categories/:category/varieties/:variety")
  async categoryVariety(@Param("category") category: string, @Param("variety") variety: string, @Query("seek") seek?: string) {
    const data = await this.catalog.categoryVariety(category, variety, seek);
    if (!data) throw notFound("Variety");
    return data;
  }

  // Literal "custom" prefix: cannot clash with catalog/categories/:category/varieties/:variety.
  @Get("catalog/custom/:slug")
  customCategory(@Param("slug") slug: string, @Query("sub") sub?: string, @Query("seek") seek?: string) {
    return this.catalog.customCategory(slug, sub || undefined, seek);
  }

  @Get("catalog/seek/:slug")
  async seek(@Param("slug") slug: string) {
    const data = await this.catalog.seek(slug);
    if (!data) throw notFound("Purpose");
    return data;
  }

  @Get("catalog/sitemap")
  sitemap() {
    return this.catalog.sitemap();
  }
}
