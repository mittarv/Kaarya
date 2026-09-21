import { prisma, type Prisma } from "../../lib/prisma.js";
import { orgAdminExists } from "../../lib/instance-identity.js";

type Db = Prisma.TransactionClient | typeof prisma;

const markComplete = async (db: Db, ownerEmail: string) => {
  const email = ownerEmail.toLowerCase().trim();
  await db.setupState.upsert({
    where: { id: 1 },
    update: { completed: true, completedAt: new Date(), ownerEmail: email },
    create: { id: 1, completed: true, completedAt: new Date(), ownerEmail: email },
  });
};

/** True when an organization superadmin can sign in (Google). */
export const installReadyForLogin = async (db: Db = prisma, options?: { repair?: boolean }) => {
  const repair = options?.repair !== false;
  const state = await db.setupState.findUnique({ where: { id: 1 } });
  if (state?.completed) {
    return true;
  }

  if (await orgAdminExists(db)) {
    if (repair) {
      const ownerStaff = await db.instanceStaff.findFirst({
        where: { isOwner: true },
        include: { user: { select: { email: true } } },
      });
      const email =
        ownerStaff?.user.email ||
        (
          await db.user.findFirst({
            where: { isPlatformSuperadmin: true },
            select: { email: true },
          })
        )?.email;
      if (email) {
        await markComplete(db, email);
      }
    }
    return true;
  }

  return false;
};
