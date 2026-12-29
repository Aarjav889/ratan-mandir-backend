import { Injectable } from "@nestjs/common";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { notFound } from "../common/zod";

export const JOURNAL_PAGE_SIZE = 12;

const cardSelect = {
  slug: true,
  title: true,
  summary: true,
  publishedAt: true,
  category: { select: { slug: true, name: true } },
} satisfies Prisma.JournalPostSelect;
type Card = Prisma.JournalPostGetPayload<{ select: typeof cardSelect }>;

const card = (p: Card) => ({
  slug: p.slug,
  title: p.title,
  summary: p.summary,
  publishedAt: p.publishedAt.toISOString(),
  category: { slug: p.category.slug, name: p.category.name },
});

@Injectable()
export class JournalService {
  constructor(private readonly prisma: PrismaService) {}

  /** Posts visitors may see: published, dated today or earlier, in a visible category. */
  private visible(extra: Prisma.JournalPostWhereInput = {}): Prisma.JournalPostWhereInput {
    return { status: "PUBLISHED", publishedAt: { lte: new Date() }, category: { hidden: false }, ...extra };
  }

  async categories() {
    const rows = await this.prisma.journalCategory.findMany({
      where: { hidden: false },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, slug: true, name: true },
    });
    return rows;
  }

  async list(categorySlug: string | undefined, rawPage: number) {
    const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.min(rawPage, 10000) : 1;
    const where = this.visible(categorySlug ? { category: { hidden: false, slug: categorySlug } } : {});
    const orderBy: Prisma.JournalPostOrderByWithRelationInput[] = [{ publishedAt: "desc" }, { id: "desc" }];
    const [total, latest, rows] = await Promise.all([
      this.prisma.journalPost.count({ where }),
      page === 1 ? this.prisma.journalPost.findFirst({ where, orderBy, select: cardSelect }) : Promise.resolve(null),
      // The newest post is shown as `latest` on page 1, so every page is shifted by one.
      this.prisma.journalPost.findMany({
        where,
        orderBy,
        skip: 1 + (page - 1) * JOURNAL_PAGE_SIZE,
        take: JOURNAL_PAGE_SIZE,
        select: cardSelect,
      }),
    ]);
    return {
      latest: latest ? card(latest) : null,
      items: rows.map(card),
      total,
      page,
      pageSize: JOURNAL_PAGE_SIZE,
      hasMore: 1 + page * JOURNAL_PAGE_SIZE < total,
    };
  }

  async bySlug(slug: string) {
    const post = await this.prisma.journalPost.findFirst({
      where: this.visible({ slug }),
      select: { ...cardSelect, body: true, metaDescription: true, updatedAt: true, categoryId: true, id: true },
    });
    if (!post) throw notFound("Post");
    const same = await this.prisma.journalPost.findMany({
      where: this.visible({ id: { not: post.id }, categoryId: post.categoryId }),
      orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
      take: 2,
      select: { ...cardSelect, id: true },
    });
    let next = same;
    if (next.length < 2) {
      const more = await this.prisma.journalPost.findMany({
        where: this.visible({ id: { notIn: [post.id, ...next.map((n) => n.id)] } }),
        orderBy: [{ publishedAt: "desc" }, { id: "desc" }],
        take: 2 - next.length,
        select: { ...cardSelect, id: true },
      });
      next = [...next, ...more];
    }
    return {
      post: {
        ...card(post),
        body: post.body,
        metaDescription: post.metaDescription,
        updatedAt: post.updatedAt.toISOString(),
      },
      readNext: next.map(card),
    };
  }
}
