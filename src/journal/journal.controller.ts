import { Controller, Get, Param, Query } from "@nestjs/common";
import { JournalService } from "./journal.service";

@Controller("journal")
export class JournalController {
  constructor(private readonly journal: JournalService) {}

  @Get("categories")
  async categories() {
    return { categories: await this.journal.categories() };
  }

  @Get("posts")
  list(@Query("category") category?: string, @Query("page") page?: string) {
    return this.journal.list(category?.trim() || undefined, Number.parseInt(page ?? "1", 10));
  }

  @Get("posts/:slug")
  one(@Param("slug") slug: string) {
    return this.journal.bySlug(slug);
  }
}
