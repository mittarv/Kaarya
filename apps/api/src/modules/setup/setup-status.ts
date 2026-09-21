import { prisma, type Prisma } from "../../lib/prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

const markComplete = async (db: Db, ownerEmail: string) => {
  const email = ownerEmail.toLowerCase().trim();
  await db.setupState.upsert({
    where: { id: 1 },
    update: { completed: true, completedAt: new Date(), ownerEmail: email },
    create: { id: 1, completed: true, completedAt: new Date(), ownerEmail: email },
  });
};

/** True when an organization superadmin can sign in with email and password. */
export const installReadyForLogin = async (db: Db = prisma, options?: { repair?: boolean }) => {
  const repair = options?.repair !== false;
  const state = await db.setupState.findUnique({ where: { id: 1 } });
  if (state?.completed) {
    return true;
  }

  const ownerStaff = await db.instanceStaff.findFirst({
    where: { isOwner: true },
    include: { user: { select: { email: true, passwordHash: true } } },
  });
  if (ownerStaff?.user?.passwordHash) {
    if (repair) {
      await markComplete(db, ownerStaff.user.email);
    }
    return true;
  }

  const legacySuperadmin = await db.user.findFirst({
    where: { isPlatformSuperadmin: true, passwordHash: { not: null } },
    select: { email: true },
  });
  if (legacySuperadmin) {
    if (repair) {
      await markComplete(db, legacySuperadmin.email);
    }
    return true;
  }

  return false;
};
