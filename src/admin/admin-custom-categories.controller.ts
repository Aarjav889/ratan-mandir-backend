import { Body, Controller, Delete, Get, HttpException, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { clearCategoryVisibilityCache } from "../catalog/category-visibility";
import { CATEGORY_TYPE_TO_TAXONOMY_SLUG } from "../catalog/mega-menu-preview";
import { slugify } from "../lib/format";

const invalid = (what: string) => (e: z.ZodError) => ({ status: 400, body: { error: `Invalid ${what}`, details: e.flatten() } });
const conflict = (error: string) => new HttpException({ error }, 409);

// Slugs a custom category may never take: storefront routes of the built-in categories.
const RESERVED_SLUGS = new Set<string>([...Object.values(CATEGORY_TYPE_TO_TAXONOMY_SLUG), "rudraksha", "mukhi", "seek", "search"]);

const status = z.enum(["LIVE", "COMING_SOON", "INACTIVE"]);
const createSchema = z.object({
  name: z.string().trim().min(2).max(60),
  description: z.string().trim().max(300).optional(),
  status: status.optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
const patchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  description: z.string().trim().max(300).optional(),
  status: status.optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
const subCreateSchema = z.object({ name: z.string().trim().min(2).max(60), status: status.optional() });
const subPatchSchema = z.object({
  name: z.string().trim().min(2).max(60).optional(),
  status: status.optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

const subSelect = { id: true, slug: true, name: true, status: true, sortOrder: true, _count: { select: { products: true } } } as const;
type SubRow = { id: string; slug: string; name: string; status: string; sortOrder: number; _count: { products: number } };
const subOut = (s: SubRow) => ({ id: s.id, slug: s.slug, name: s.name, status: s.status, sortOrder: s.sortOrder, products: s._count.products });

@Controller("admin")
@UseGuards(AdminGuard)
export class AdminCustomCategoriesController {
  constructor(private readonly prisma: PrismaService) {}

  private async load(id: string) {
    const c = await this.prisma.customCategory.findUnique({
      where: { id },
      include: { _count: { select: { products: true } }, subCategories: { orderBy: { sortOrder: "asc" }, select: subSelect } },
    });
    if (!c) throw notFound("Category");
    return {
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      status: c.status,
      sortOrder: c.sortOrder,
      products: c._count.products,
      subCategories: c.subCategories.map(subOut),
    };
  }

  @Get("custom-categories/:id")
  async get(@Param("id") id: string) {
    return { category: await this.load(id) };
  }

  @Post("custom-categories")
  async create(@Body() body: unknown) {
    const data = parseOrThrow(createSchema, body, invalid("category"));
    const slug = slugify(data.name);
    if (!slug || /^\d+$/.test(slug)) throw conflict("That name can't be used as a category URL — add some letters.");
    if (RESERVED_SLUGS.has(slug)) throw conflict(`"${slug}" is already a built-in category.`);
    if (await this.prisma.customCategory.findUnique({ where: { slug } })) throw conflict("A category with this name already exists.");
    let sortOrder = data.sortOrder;
    if (sortOrder === undefined) {
      const max = await this.prisma.customCategory.aggregate({ _max: { sortOrder: true } });
      sortOrder = Math.max(max._max.sortOrder ?? 0, 8) + 1;
    }
    const created = await this.prisma.customCategory.create({
      data: { slug, name: data.name, description: data.description ?? "", status: data.status ?? "LIVE", sortOrder },
    });
    clearCategoryVisibilityCache();
    return { category: await this.load(created.id) };
  }

  @Patch("custom-categories/:id")
  async update(@Param("id") id: string, @Body() body: unknown) {
    const data = parseOrThrow(patchSchema, body, invalid("category"));
    await this.load(id);
    await this.prisma.customCategory.update({ where: { id }, data }); // slug is never changed on rename
    clearCategoryVisibilityCache();
    return { category: await this.load(id) };
  }

  @Delete("custom-categories/:id")
  async remove(@Param("id") id: string) {
    const c = await this.load(id);
    if (c.products > 0) throw conflict("This category still has products — move or delete them first.");
    await this.prisma.customCategory.delete({ where: { id } });
    clearCategoryVisibilityCache();
    return { ok: true };
  }

  @Post("custom-categories/:id/sub-categories")
  async createSub(@Param("id") id: string, @Body() body: unknown) {
    const data = parseOrThrow(subCreateSchema, body, invalid("sub-category"));
    await this.load(id);
    const slug = slugify(data.name);
    if (!slug || /^\d+$/.test(slug)) throw conflict("That name can't be used as a URL — add some letters.");
    if (await this.prisma.subCategory.findUnique({ where: { categoryId_slug: { categoryId: id, slug } } })) {
      throw conflict("A sub-category with this name already exists.");
    }
    const max = await this.prisma.subCategory.aggregate({ where: { categoryId: id }, _max: { sortOrder: true } });
    const sub = await this.prisma.subCategory.create({
      data: { categoryId: id, slug, name: data.name, status: data.status ?? "LIVE", sortOrder: (max._max.sortOrder ?? 0) + 1 },
      select: subSelect,
    });
    clearCategoryVisibilityCache();
    return { subCategory: subOut(sub) };
  }

  @Patch("sub-categories/:id")
  async updateSub(@Param("id") id: string, @Body() body: unknown) {
    const data = parseOrThrow(subPatchSchema, body, invalid("sub-category"));
    if (!(await this.prisma.subCategory.findUnique({ where: { id } }))) throw notFound("Sub-category");
    const sub = await this.prisma.subCategory.update({ where: { id }, data, select: subSelect }); // slug unchanged
    clearCategoryVisibilityCache();
    return { subCategory: subOut(sub) };
  }

  @Delete("sub-categories/:id")
  async removeSub(@Param("id") id: string) {
    const sub = await this.prisma.subCategory.findUnique({ where: { id }, select: { id: true, _count: { select: { products: true } } } });
    if (!sub) throw notFound("Sub-category");
    if (sub._count.products > 0) throw conflict("This sub-category still has products — move them first.");
    await this.prisma.subCategory.delete({ where: { id } });
    clearCategoryVisibilityCache();
    return { ok: true };
  }
}
