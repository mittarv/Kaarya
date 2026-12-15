// Local-only test seed for hrms_test. Not committed.
import { randomUUID } from "node:crypto";
import { prisma } from "./src/lib/prisma.js";
import { registerAdmin } from "./src/modules/identity/register.js";
import { provisionMembership } from "./src/modules/employees/provision.js";

if (!process.env.DATABASE_URL?.includes("localhost:3306/hrms_test")) {
  throw new Error("Refusing to seed: DATABASE_URL is not the local hrms_test database.");
}

// Local Docker on Windows is slow; give interactive transactions more time in this script only.
const originalTransaction = prisma.$transaction.bind(prisma) as (...args: unknown[]) => unknown;
(prisma as unknown as { $transaction: unknown }).$transaction = (first: unknown, options?: unknown) =>
  typeof first === "function"
    ? originalTransaction(first, { timeout: 60_000, maxWait: 20_000 })
    : originalTransaction(first, options);

const org = await prisma.organization.findFirstOrThrow({ where: { name: "Local Test Org" } });
const department =
  (await prisma.department.findFirst({ where: { organizationId: org.id, nameKey: "engineering" } })) ??
  (await prisma.department.create({
    data: { organizationId: org.id, name: "Engineering", nameKey: "engineering" },
  }));
const designation =
  (await prisma.designation.findFirst({ where: { organizationId: org.id, nameKey: "engineer" } })) ??
  await prisma.designation.create({
  data: {
    organizationId: org.id,
    name: "Engineer",
    nameKey: "engineer",
    parentKey: `department:${department.id}`,
    departmentId: department.id,
  },
});
const employee = await prisma.user.upsert({
  where: { email: "emp@local.test" },
  create: { email: "emp@local.test", firstName: "Esha", lastName: "Employee", emailVerified: true },
  update: {},
});
await provisionMembership(prisma, {
  userId: employee.id,
  organizationId: org.id,
  roleSlug: "employee",
  draft: { departmentId: department.id, designationId: designation.id, employeeNumber: "E-001" },
});
console.log("seeded org", org.slug);
await prisma.$disconnect();
