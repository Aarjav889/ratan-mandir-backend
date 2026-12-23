// Lists customers that have no loginPhone (read-only).
// Run: npx ts-node scripts/list-customers-without-login-phone.ts
import { PrismaClient } from "@prisma/client";

async function main() {
  const prisma = new PrismaClient();
  const rows = await prisma.customer.findMany({
    where: { loginPhone: null },
    select: { id: true, name: true, email: true, phone: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  console.log(`${rows.length} customer(s) without loginPhone`);
  console.table(rows);
  await prisma.$disconnect();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
