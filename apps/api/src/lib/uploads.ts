import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(process.cwd(), "uploads");

const TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

const saveLogo = async (dir: string, publicPath: string, dataUrl: string) => {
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
  const ext = TYPES[mime];
  await fs.mkdir(dir, { recursive: true });
  const filename = `logo.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `${publicPath}/${filename}?v=${Date.now()}`;
};

export const saveOrgLogo = async (organizationId: string, dataUrl: string) =>
  saveLogo(path.join(ROOT, "orgs", organizationId), `/uploads/orgs/${organizationId}`, dataUrl);

export const saveCompanyLogo = async (organizationId: string, companyId: string, dataUrl: string) =>
  saveLogo(
    path.join(ROOT, "orgs", organizationId, "companies", companyId),
    `/uploads/orgs/${organizationId}/companies/${companyId}`,
    dataUrl,
  );

export const uploadsRoot = ROOT;
