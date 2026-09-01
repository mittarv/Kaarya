import fs from "node:fs/promises";
import path from "node:path";
import { logger } from "./logger.js";
import { prisma } from "./prisma.js";

const ROOT = path.resolve(process.cwd(), "uploads");

const TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

export const allowedLogoMime = (mime: string) => Object.hasOwn(TYPES, mime.toLowerCase());

export const isInlineLogoUrl = (url: string | null | undefined) =>
  typeof url === "string" && /^data:image\//i.test(url.trim());

const parseDataUrl = (dataUrl: string) => {
  const match = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,(.+)$/i.exec(
    dataUrl.replace(/\s/g, ""),
  );
  if (!match) {
    throw new Error("Logo must be a PNG, JPEG, WebP, or SVG.");
  }
  const mime = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > 1.5 * 1024 * 1024) {
    throw new Error("Logo must be under 1.5 MB.");
  }
  return { mime, buffer };
};

const saveLogoBuffer = async (dir: string, publicPath: string, buffer: Buffer, mime: string) => {
  const normalizedMime = mime.toLowerCase();
  const ext = TYPES[normalizedMime];
  if (!ext) {
    throw new Error("Logo must be a PNG, JPEG, WebP, or SVG.");
  }
  if (buffer.length > 1.5 * 1024 * 1024) {
    throw new Error("Logo must be under 1.5 MB.");
  }
  await fs.mkdir(dir, { recursive: true });
  const filename = `logo.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `${publicPath}/${filename}?v=${Date.now()}`;
};

export const saveOrgLogoBuffer = async (organizationId: string, buffer: Buffer, mime: string) =>
  saveLogoBuffer(
    path.join(ROOT, "orgs", organizationId),
    `/uploads/orgs/${organizationId}`,
    buffer,
    mime,
  );

export const saveCompanyLogoBuffer = async (
  organizationId: string,
  companyId: string,
  buffer: Buffer,
  mime: string,
) =>
  saveLogoBuffer(
    path.join(ROOT, "orgs", organizationId, "companies", companyId),
    `/uploads/orgs/${organizationId}/companies/${companyId}`,
    buffer,
    mime,
  );

export const saveUserAvatarBuffer = async (userId: string, buffer: Buffer, mime: string) => {
  const dir = path.join(ROOT, "users", userId);
  const publicPath = `/uploads/users/${userId}`;
  const normalizedMime = mime.toLowerCase();
  const ext = TYPES[normalizedMime];
  if (!ext) {
    throw new Error("Photo must be a PNG, JPEG, WebP, or SVG.");
  }
  if (buffer.length > 1.5 * 1024 * 1024) {
    throw new Error("Photo must be under 1.5 MB.");
  }
  await fs.mkdir(dir, { recursive: true });
  const filename = `avatar.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `${publicPath}/${filename}?v=${Date.now()}`;
};

/** Legacy helper — only for migrating inline data URLs already stored in the database. */
export const saveOrgLogoFromDataUrl = async (organizationId: string, dataUrl: string) => {
  const { mime, buffer } = parseDataUrl(dataUrl);
  return saveOrgLogoBuffer(organizationId, buffer, mime);
};

/** Legacy helper — only for migrating inline data URLs already stored in the database. */
export const saveCompanyLogoFromDataUrl = async (
  organizationId: string,
  companyId: string,
  dataUrl: string,
) => {
  const { mime, buffer } = parseDataUrl(dataUrl);
  return saveCompanyLogoBuffer(organizationId, companyId, buffer, mime);
};

export const uploadsRoot = ROOT;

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
      logger.info({ organizationId: organization.id }, "Migrated inline organization logo to disk");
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
      logger.info({ companyId: company.id }, "Migrated inline company logo to disk");
    } catch (error) {
      logger.warn({ companyId: company.id, err: error }, "Could not migrate inline company logo");
    }
  }
}
