import "dotenv/config";
import { hashPassword } from "../lib/password.js";
import { prisma } from "../lib/prisma.js";

const email = process.argv[2]?.toLowerCase();
const plain = process.argv[3];

if (!email || !plain) {
  console.error("Usage: tsx reset-password.ts <email> <new-password>");
  process.exit(1);
}

const user = await prisma.user.findUnique({ where: { email } });
if (!user) {
  console.error("User not found:", email);
  process.exit(1);
}

if (!user.isPlatformSuperadmin) {
  console.error(
    "Entity accounts sign in with a one-time code. This script is for Organization Superadmin only.",
  );
  process.exit(1);
}

await prisma.user.update({
  where: { id: user.id },
  data: { passwordHash: await hashPassword(plain) },
});

console.log("Password updated for", email);
await prisma.$disconnect();
