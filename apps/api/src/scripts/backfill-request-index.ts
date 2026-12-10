import "dotenv/config";
import { prisma } from "../lib/prisma.js";
import { backfillRequestIndex } from "../modules/employees/request-index.js";

// Run once at release (HRMS-135): indexes every request type created in the last 12 months.
// Safe to re-run; rows are upserted by source.
const months = Number(process.argv[2] ?? 12);
if (!Number.isFinite(months) || months <= 0) {
  console.error("Usage: tsx backfill-request-index.ts [months=12]");
  process.exit(1);
}

const since = new Date();
since.setMonth(since.getMonth() - months);

const organizations = await prisma.organization.findMany({ select: { id: true, slug: true } });
let total = 0;
for (const organization of organizations) {
  const count = await backfillRequestIndex(organization.id, since);
  total += count;
  console.log(`${organization.slug}: ${count} requests indexed`);
}
console.log(`Done: ${total} requests across ${organizations.length} organizations.`);
await prisma.$disconnect();
