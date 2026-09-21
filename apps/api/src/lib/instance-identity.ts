import { randomUUID } from "node:crypto";
import { prisma, type Prisma } from "./prisma.js";

export type GoogleOAuthMode = "relay" | "own";

type Db = Prisma.TransactionClient | typeof prisma;

const isMode = (value: string | null | undefined): value is GoogleOAuthMode =>
  value === "relay" || value === "own";

export const ensureInstance = async (db: Db = prisma) => {
  const existing = await db.instance.findUnique({ where: { singleton: 1 } });
  if (existing) {
    return existing;
  }
  try {
    return await db.instance.create({
      data: {
        id: randomUUID(),
        singleton: 1,
        googleOAuthMode: "relay",
      },
    });
  } catch {
    const raced = await db.instance.findUnique({ where: { singleton: 1 } });
    if (!raced) {
      throw new Error("Failed to create instance identity row.");
    }
    return raced;
  }
};

export const getGoogleOAuthMode = async (db: Db = prisma): Promise<GoogleOAuthMode> => {
  const instance = await ensureInstance(db);
  return isMode(instance.googleOAuthMode) ? instance.googleOAuthMode : "relay";
};

export const setGoogleOAuthMode = async (mode: GoogleOAuthMode, db: Db = prisma) => {
  const instance = await ensureInstance(db);
  return await db.instance.update({
    where: { id: instance.id },
    data: { googleOAuthMode: mode },
  });
};

/** True when any Org Admin (owner staff or platform superadmin) already exists. */
export const orgAdminExists = async (db: Db = prisma) => {
  const owner = await db.instanceStaff.findFirst({
    where: { isOwner: true },
    select: { id: true },
  });
  if (owner) {
    return true;
  }
  const superadmin = await db.user.findFirst({
    where: { isPlatformSuperadmin: true },
    select: { id: true },
  });
  return Boolean(superadmin);
};
