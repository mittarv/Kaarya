import { buildColorScheme, DEFAULT_ORG_COLORS, isColorScheme, type ColorScheme } from "./colors.js";
import { Prisma, prisma } from "./prisma.js";

export const DEFAULT_INSTANCE_NAME = "Organization admin";

const ORGANIZATION_NAME_RE = /^[\p{L}\p{N}\s\-&.,]+$/u;

export const parseOrganizationName = (value: string) => {
  const name = value.trim().replace(/\s+/g, " ");
  if (name.length < 2) {
    return { ok: false as const, message: "Organization name must be at least 2 characters." };
  }
  if (name.length > 100) {
    return { ok: false as const, message: "Organization name must be 100 characters or fewer." };
  }
  if (!ORGANIZATION_NAME_RE.test(name)) {
    return {
      ok: false as const,
      message: "Organization name can include letters, numbers, spaces, and - & . ,",
    };
  }
  return { ok: true as const, name };
};

export const defaultInstanceColorScheme = (): ColorScheme => buildColorScheme(DEFAULT_ORG_COLORS);

export const getInstanceColorScheme = async (
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<ColorScheme> => {
  try {
    const row = await db.instanceBranding.findUnique({
      where: { id: 1 },
      select: { colorScheme: true },
    });
    const stored = row?.colorScheme;
    if (isColorScheme(stored)) {
      return stored;
    }
  } catch {
    /* branding row or schema may be incomplete during migrate */
  }
  return defaultInstanceColorScheme();
};

export const getInstanceName = async (
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<string> => {
  try {
    const row = await db.instanceBranding.findUnique({
      where: { id: 1 },
      select: { name: true },
    });
    const name = row?.name?.trim();
    return name || DEFAULT_INSTANCE_NAME;
  } catch {
    return DEFAULT_INSTANCE_NAME;
  }
};

export const saveInstanceName = async (
  name: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
) => {
  const colorScheme = (await getInstanceColorScheme(db)) as Prisma.InputJsonValue;
  return db.instanceBranding.upsert({
    where: { id: 1 },
    update: { name },
    create: { id: 1, name, colorScheme },
  });
};

export const saveInstanceColorScheme = async (colorScheme: ColorScheme) => {
  const data = colorScheme as Prisma.InputJsonValue;
  return prisma.instanceBranding.upsert({
    where: { id: 1 },
    update: { colorScheme: data },
    create: { id: 1, colorScheme: data },
  });
};
