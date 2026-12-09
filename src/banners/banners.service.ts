import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

export const CATEGORY_BANNER_SLUGS = [
  "rudraksha",
  "gemstones",
  "energy-stones",
  "karungali",
  "vastu",
  "zodiac",
  "spiritual-jewellery",
  "gifting",
] as const;

export interface AnnouncementSetting {
  enabled: boolean;
  messages: string[];
}

// Shown until an admin saves their own.
export const DEFAULT_ANNOUNCEMENT: AnnouncementSetting = {
  enabled: true,
  messages: ["Free Shipping on Orders Above ₹499", "Authenticity Guaranteed", "Special Offers Inside"],
};

const ANNOUNCEMENT_KEY = "announcement";

@Injectable()
export class BannersService {
  constructor(private readonly prisma: PrismaService) {}

  activeHeroSlides() {
    return this.prisma.heroSlide.findMany({
      where: { isActive: true },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
  }

  allHeroSlides() {
    return this.prisma.heroSlide.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }] });
  }

  activeCategoryBanner(slug: string) {
    return this.prisma.categoryBanner.findFirst({ where: { categorySlug: slug, isActive: true } });
  }

  async getAnnouncement(): Promise<AnnouncementSetting> {
    const row = await this.prisma.siteSetting.findUnique({ where: { key: ANNOUNCEMENT_KEY } });
    const v = row?.value as Partial<AnnouncementSetting> | undefined;
    if (!v || !Array.isArray(v.messages)) return DEFAULT_ANNOUNCEMENT;
    return { enabled: v.enabled !== false, messages: v.messages.filter((m) => typeof m === "string") };
  }

  async setAnnouncement(value: AnnouncementSetting): Promise<AnnouncementSetting> {
    await this.prisma.siteSetting.upsert({
      where: { key: ANNOUNCEMENT_KEY },
      update: { value: value as object },
      create: { key: ANNOUNCEMENT_KEY, value: value as object },
    });
    return value;
  }
}
