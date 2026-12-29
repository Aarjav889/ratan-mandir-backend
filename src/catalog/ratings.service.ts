import { Injectable } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

export interface RatingSummary {
  rating: number;
  count: number;
}

@Injectable()
export class RatingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Computes average rating + review count per product via a single aggregate query. */
  async getRatingsMap(productIds: string[]): Promise<Record<string, RatingSummary>> {
    if (productIds.length === 0) return {};

    const grouped = await this.prisma.review.groupBy({
      by: ["productId"],
      where: { productId: { in: productIds }, isVerified: true },
      _avg: { rating: true },
      _count: { rating: true },
    });

    return Object.fromEntries(
      grouped.map((g) => [g.productId, { rating: g._avg.rating ?? 0, count: g._count.rating }])
    );
  }
}
