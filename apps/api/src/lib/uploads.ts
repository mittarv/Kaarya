import { logger } from "./logger.js";
import { prisma } from "./prisma.js";
import { getLogoStorage } from "./storage/create-logo-storage.js";
import { browserBrandLogoUrl } from "./storage/logo-keys.js";
import { allowedLogoMime, isInlineLogoUrl, parseInlineLogoDataUrl } from "./storage/logo-mime.js";

export { allowedLogoMime, isInlineLogoUrl };

export const saveOrgLogoBuffer = async (organizationId: string, buffer: Buffer, mime: string) => {
  const url = await getLogoStorage().saveOrgLogo(organizationId, buffer, mime);
  return browserBrandLogoUrl(organizationId, url) ?? url;
};

export const saveCompanyLogoBuffer = async (
  organizationId: string,
  companyId: string,
  buffer: Buffer,
  mime: string,
) => {
  const url = await getLogoStorage().saveCompanyLogo(organizationId, companyId, buffer, mime);
  return browserBrandLogoUrl(organizationId, url) ?? url;
};

export const saveUserAvatarBuffer = async (userId: string, buffer: Buffer, mime: string) =>
  getLogoStorage().saveUserAvatar(userId, buffer, mime);

/** Legacy helper — only for migrating inline data URLs already stored in the database. */
export const saveOrgLogoFromDataUrl = async (organizationId: string, dataUrl: string) => {
  const { mime, buffer } = parseInlineLogoDataUrl(dataUrl);
  return saveOrgLogoBuffer(organizationId, buffer, mime);
};

/** Legacy helper — only for migrating inline data URLs already stored in the database. */
export const saveCompanyLogoFromDataUrl = async (
  organizationId: string,
  companyId: string,
  dataUrl: string,
) => {
  const { mime, buffer } = parseInlineLogoDataUrl(dataUrl);
  return saveCompanyLogoBuffer(organizationId, companyId, buffer, mime);
};

export const uploadsRoot = () => getLogoStorage().localUploadsRoot;

export async function migrateInlineLogos(): Promise<void> {
  const [organizations, companies] = await Promise.all([
    prisma.organization.findMany({
      where: { logoUrl: { startsWith: "data:" } },
      select: { id: true, logoUrl: true },
    }),
    prisma.company.findMany({
      where: { logoUrl: { startsWith: "data:" } },
      select: { id: true, organizationId: true, logoUrl: true },
    }),
  ]);

  for (const organization of organizations) {
    if (!organization.logoUrl) {
      continue;
    }
    try {
      const logoUrl = await saveOrgLogoFromDataUrl(organization.id, organization.logoUrl);
      await prisma.organization.update({
        where: { id: organization.id },
        data: { logoUrl },
      });
      logger.info(
        { organizationId: organization.id },
        "Migrated inline organization logo to storage",
      );
    } catch (error) {
      logger.warn(
        { organizationId: organization.id, err: error },
        "Could not migrate inline organization logo",
      );
    }
  }

  for (const company of companies) {
    if (!company.logoUrl) {
      continue;
    }
    try {
      const logoUrl = await saveCompanyLogoFromDataUrl(
        company.organizationId,
        company.id,
        company.logoUrl,
      );
      await prisma.company.update({
        where: { id: company.id },
        data: { logoUrl },
      });
      logger.info({ companyId: company.id }, "Migrated inline company logo to storage");
    } catch (error) {
      logger.warn({ companyId: company.id, err: error }, "Could not migrate inline company logo");
    }
  }
}
