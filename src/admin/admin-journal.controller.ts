import { Body, Controller, Delete, Get, HttpException, Param, Patch, Post, Query, UseGuards } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { PrismaService } from "../prisma/prisma.service";
import { AdminGuard } from "../auth/guards";
import { notFound, parseOrThrow } from "../common/zod";
import { slugify } from "../lib/format";
import { sanitizeJournalHtml } from "../journal/sanitize";

const invalid = (what: string) => (e: z.ZodError) => ({ status: 400, body: { error: `Invalid ${what}`, details: e.flatten() } });
const conflict = (error: string) => new HttpException({ error }, 409);
const bad = (error: string) => new HttpException({ error }, 400);

const postFields = {
  title: z.string().trim().min(1).max(200),
  summary: z.string().trim().max(500),
  body: z.string().max(200_000),
  categoryId: z.string().min(1),
  status: z.enum(["DRAFT", "PUBLISHED"]),
  publishedAt: z.coerce.date(),
  slug: z.string().trim().max(120),
  metaDescription: z.string().trim().max(300),
};
const createSchema = z.object({
  title: postFields.title,
  categoryId: postFields.categoryId,
  summary: postFields.summary.optional(),
  body: postFields.body.optional(),
  status: postFields.status.optional(),
  publishedAt: postFields.publishedAt.optional(),
  slug: postFields.slug.optional(),
  metaDescription: postFields.metaDescription.optional(),
});
const patchSchema = createSchema.partial();

const catCreate = z.object({
  name: z.string().trim().min(2).max(60),
  hidden: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});
const catPatch = catCreate.partial();

const postInclude = { category: { select: { id: true, slug: true, name: true, hidden: true } } } satisfies Prisma.JournalPostInclude;
type PostRow = Prisma.JournalPostGetPayload<{ include: typeof postInclude }>;

const displayStatus = (p: { status: string; publishedAt: Date }) =>
  p.status === "DRAFT" ? "draft" : p.publishedAt.getTime() > Date.now() ? "scheduled" : "published";

const rowOut = (p: PostRow) => ({
  id: p.id,
  slug: p.slug,
  title: p.title,
  status: p.status,
  displayStatus: displayStatus(p),
  publishedAt: p.publishedAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
  category: p.category,
});
const fullOut = (p: PostRow) => ({
  ...rowOut(p),
  summary: p.summary,
  body: p.body,
  categoryId: p.categoryId,
  metaDescription: p.metaDescription,
  createdAt: p.createdAt.toISOString(),
});

@Controller("admin/journal")
@UseGuards(AdminGuard)
export class AdminJournalController {
  constructor(private readonly prisma: PrismaService) {}

  private async loadPost(id: string) {
    const p = await this.prisma.journalPost.findUnique({ where: { id }, include: postInclude });
    if (!p) throw notFound("Post");
    return p;
  }

  private async uniqueSlug(desired: string, explicit: boolean, excludeId?: string) {
    const slug = slugify(desired);
    if (!slug) throw bad("The page address needs some letters or numbers.");
    const clash = await this.prisma.journalPost.findUnique({ where: { slug }, select: { id: true } });
    if (clash && clash.id !== excludeId) {
      throw conflict(explicit ? "That page address is already used by another post." : "A post with this title already exists — change the page address.");
    }
    return slug;
  }

  private async assertCategory(id: string) {
    if (!(await this.prisma.journalCategory.findUnique({ where: { id }, select: { id: true } }))) throw bad("Category not found.");
  }

  // ------------------------------------------------------------- posts ----

  @Get("posts")
  async list(@Query("status") statusQ?: string, @Query("q") q?: string) {
    const now = new Date();
    const [all, published, scheduled, draft] = await Promise.all([
      this.prisma.journalPost.count(),
      this.prisma.journalPost.count({ where: { status: "PUBLISHED", publishedAt: { lte: now } } }),
      this.prisma.journalPost.count({ where: { status: "PUBLISHED", publishedAt: { gt: now } } }),
      this.prisma.journalPost.count({ where: { status: "DRAFT" } }),
    ]);
    const where: Prisma.JournalPostWhereInput = {};
    if (statusQ === "published") Object.assign(where, { status: "PUBLISHED", publishedAt: { lte: now } });
    else if (statusQ === "scheduled") Object.assign(where, { status: "PUBLISHED", publishedAt: { gt: now } });
    else if (statusQ === "draft") where.status = "DRAFT";
    const term = q?.trim();
    if (term) where.title = { contains: term, mode: "insensitive" };
    const rows = await this.prisma.journalPost.findMany({
      where,
      include: postInclude,
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
    });
    return { counts: { all, published, scheduled, draft }, posts: rows.map(rowOut) };
  }

  @Get("posts/:id")
  async get(@Param("id") id: string) {
    return { post: fullOut(await this.loadPost(id)) };
  }

  @Post("posts")
  async create(@Body() body: unknown) {
    const d = parseOrThrow(createSchema, body, invalid("post"));
    await this.assertCategory(d.categoryId);
    const slug = await this.uniqueSlug(d.slug || d.title, !!d.slug);
    const summary = d.summary ?? "";
    const html = sanitizeJournalHtml(d.body ?? "");
    const status = d.status ?? "DRAFT";
    if (status === "PUBLISHED" && (!summary || !html)) throw bad("Add a summary and article text before publishing.");
    const created = await this.prisma.journalPost.create({
      data: {
        slug,
        title: d.title,
        summary,
        body: html,
        categoryId: d.categoryId,
        status,
        publishedAt: d.publishedAt ?? new Date(),
        metaDescription: d.metaDescription ?? "",
      },
      include: postInclude,
    });
    return { post: fullOut(created) };
  }

  @Patch("posts/:id")
  async update(@Param("id") id: string, @Body() body: unknown) {
    const d = parseOrThrow(patchSchema, body, invalid("post"));
    const existing = await this.loadPost(id);
    const data: Prisma.JournalPostUncheckedUpdateInput = {};
    if (d.title !== undefined) data.title = d.title;
    if (d.summary !== undefined) data.summary = d.summary;
    if (d.body !== undefined) data.body = sanitizeJournalHtml(d.body);
    if (d.status !== undefined) data.status = d.status;
    if (d.publishedAt !== undefined) data.publishedAt = d.publishedAt;
    if (d.metaDescription !== undefined) data.metaDescription = d.metaDescription;
    if (d.categoryId !== undefined) {
      await this.assertCategory(d.categoryId);
      data.categoryId = d.categoryId;
    }
    if (d.slug !== undefined && d.slug !== "") data.slug = await this.uniqueSlug(d.slug, true, id);
    const finalStatus = d.status ?? existing.status;
    if (finalStatus === "PUBLISHED") {
      const summary = d.summary ?? existing.summary;
      const html = (data.body as string | undefined) ?? existing.body;
      if (!summary || !html) throw bad("Add a summary and article text before publishing.");
    }
    await this.prisma.journalPost.update({ where: { id }, data });
    return { post: fullOut(await this.loadPost(id)) };
  }

  @Delete("posts/:id")
  async remove(@Param("id") id: string) {
    await this.loadPost(id);
    await this.prisma.journalPost.delete({ where: { id } });
    return { ok: true };
  }

  // -------------------------------------------------------- categories ----

  private async catRow(id: string) {
    const c = await this.prisma.journalCategory.findUnique({ where: { id }, include: { _count: { select: { posts: true } } } });
    if (!c) throw notFound("Category");
    return { id: c.id, slug: c.slug, name: c.name, hidden: c.hidden, sortOrder: c.sortOrder, posts: c._count.posts };
  }

  @Get("categories")
  async categories() {
    const rows = await this.prisma.journalCategory.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { _count: { select: { posts: true } } },
    });
    return {
      categories: rows.map((c) => ({ id: c.id, slug: c.slug, name: c.name, hidden: c.hidden, sortOrder: c.sortOrder, posts: c._count.posts })),
    };
  }

  @Post("categories")
  async createCategory(@Body() body: unknown) {
    const d = parseOrThrow(catCreate, body, invalid("category"));
    const slug = slugify(d.name);
    if (!slug) throw bad("That name can't be used — add some letters.");
    if (await this.prisma.journalCategory.findUnique({ where: { slug } })) throw conflict("A category with this name already exists.");
    let sortOrder = d.sortOrder;
    if (sortOrder === undefined) {
      const max = await this.prisma.journalCategory.aggregate({ _max: { sortOrder: true } });
      sortOrder = (max._max.sortOrder ?? 0) + 1;
    }
    const c = await this.prisma.journalCategory.create({ data: { slug, name: d.name, hidden: d.hidden ?? false, sortOrder } });
    return { category: await this.catRow(c.id) };
  }

  @Patch("categories/:id")
  async updateCategory(@Param("id") id: string, @Body() body: unknown) {
    const d = parseOrThrow(catPatch, body, invalid("category"));
    await this.catRow(id);
    await this.prisma.journalCategory.update({ where: { id }, data: d }); // slug never changes on rename
    return { category: await this.catRow(id) };
  }
}
