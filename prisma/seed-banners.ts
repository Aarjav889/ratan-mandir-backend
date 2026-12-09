/**
 * Seeds the banner tables with the content that used to be hard-coded in the
 * storefront (3 hero slides + 3 announcement messages).
 *
 * Safe to run against a live database: it only inserts when the tables are
 * empty and never touches products, orders or customers.
 *
 * Run with: npm run seed:banners
 */
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

async function main() {
  if ((await prisma.heroSlide.count()) === 0) {
    await prisma.heroSlide.createMany({
      data: [
        {
          position: 0,
          theme: "LIGHT",
          textAlign: "LEFT",
          eyebrow: "रतन मंदिर",
          heading: "Ancient Wisdom. Modern Energy.",
          subtext:
            "Discover thoughtfully sourced, lab-certified Rudraksha and gemstones designed to become part of your everyday journey — sourced directly from Nepal, Indonesia and Ceylon.",
          primaryLabel: "Explore Collection",
          primaryHref: "/shop/rudraksha",
          secondaryLabel: "Find Your Energy",
          secondaryHref: "/shop/gemstones",
        },
        {
          position: 1,
          theme: "LIGHT",
          textAlign: "LEFT",
          desktopImageUrl: "/images/RatanMandir_Bracelet_Set_2/06_Wrist_Lifestyle.jpg",
          mobileImageUrl: "/images/RatanMandir_Bracelet_Set_2/06_Wrist_Lifestyle.jpg",
          altText: "Multi-gemstone bracelet worn on the wrist",
          eyebrow: "Real Stones. Real Energy.",
          heading: "Gemstone Bracelets, Worn Every Day",
          subtext:
            "Natural multi-stone bracelets blending Tiger's Eye, Pyrite and more — for balance, confidence and prosperity, wherever the day takes you.",
          primaryLabel: "Shop Energy Stones",
          primaryHref: "/shop/energy-stones/pyrite-wearables",
        },
        {
          position: 2,
          theme: "DARK",
          textAlign: "CENTER",
          eyebrow: "Our Promise to You",
          heading: "Certified Authentic. Shipped Free Above ₹499.",
          subtext:
            "Every piece is lab-certified and ships with a certificate of authenticity — no exceptions.",
          primaryLabel: "Shop Rudraksha",
          primaryHref: "/shop/rudraksha",
        },
      ],
    });
    console.log("Seeded 3 hero slides.");
  } else {
    console.log("Hero slides already exist — skipped.");
  }

  await prisma.siteSetting.upsert({
    where: { key: "announcement" },
    update: {},
    create: {
      key: "announcement",
      value: {
        enabled: true,
        messages: ["Free Shipping on Orders Above ₹499", "Authenticity Guaranteed", "Special Offers Inside"],
      },
    },
  });
  console.log("Announcement bar ready.");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
