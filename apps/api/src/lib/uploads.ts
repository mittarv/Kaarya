import fs from "node:fs/promises";
import path from "node:path";

const ROOT = path.resolve(process.cwd(), "uploads");

const TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

export const saveOrgLogo = async (organizationId: string, dataUrl: string) => {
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
  const dir = path.join(ROOT, "orgs", organizationId);
  await fs.mkdir(dir, { recursive: true });
  const filename = `logo.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return `/uploads/orgs/${organizationId}/${filename}?v=${Date.now()}`;
};

export const uploadsRoot = ROOT;
