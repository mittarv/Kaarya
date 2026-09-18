import { buildColorScheme, DEFAULT_ORG_COLORS, isColorScheme, type ColorScheme } from "./colors.js";
import { Prisma, prisma } from "./prisma.js";

export const defaultInstanceColorScheme = (): ColorScheme => buildColorScheme(DEFAULT_ORG_COLORS);

export const getInstanceColorScheme = async (
  db: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<ColorScheme> => {
  const row = await db.instanceBranding.findUnique({ where: { id: 1 } });
  const stored = row?.colorScheme;
  if (isColorScheme(stored)) {
    return stored;
  }
  return defaultInstanceColorScheme();
};

export const saveInstanceColorScheme = async (colorScheme: ColorScheme) => {
  const data = colorScheme as Prisma.InputJsonValue;
  return prisma.instanceBranding.upsert({
    where: { id: 1 },
    update: { colorScheme: data },
    create: { id: 1, colorScheme: data },
  });
};
