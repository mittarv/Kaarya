import path from "node:path";
import { logoExtensionForMime } from "./logo-mime.js";

const logoFilename = (mime: string) => `logo.${logoExtensionForMime(mime)}`;

export const orgLogoObjectKey = (organizationId: string, mime: string) =>
  path.posix.join("orgs", organizationId, logoFilename(mime));

export const BRAND_LOGO_ROUTE = "/api/branding";

export const isBrandLogoKey = (key: string) =>
  /^orgs\/[\w-]+\/(?:companies\/[\w-]+\/)?logo\.(?:png|jpg|webp|svg)$/.test(key);

const storedBrandLogoKey = (url: string, publicUrlBase?: string) => {
  const storedUrl = url.split("?")[0];
  for (const base of [BRAND_LOGO_ROUTE, "/uploads", publicUrlBase]) {
    if (!base) continue;
    const prefix = `${base.replace(/\/+$/, "")}/`;
    if (!storedUrl.startsWith(prefix)) continue;
    const key = storedUrl.slice(prefix.length);
    if (isBrandLogoKey(key)) return key;
  }
  return null;
};

export const browserBrandLogoUrl = (organizationId: string, url: string | null) => {
  if (!url) return null;
  const key = storedBrandLogoKey(url, process.env.S3_PUBLIC_URL_BASE?.trim());
  if (!key || key.split("/")[1] !== organizationId) return url;
  const version = new URLSearchParams(url.split("?")[1]).get("v");
  return `${BRAND_LOGO_ROUTE}/${key}${version ? `?v=${encodeURIComponent(version)}` : ""}`;
};

// PDFKit accepts PNG and JPEG. Only read app-managed files within this organization.
export const orgRasterLogoKey = (organizationId: string, url: string, publicUrlBase: string) => {
  const key = storedBrandLogoKey(url, publicUrlBase);
  if (!key || key.split("/")[1] !== organizationId || !/\.(?:png|jpg)$/.test(key)) return null;
  return key;
};

export const companyLogoObjectKey = (organizationId: string, companyId: string, mime: string) =>
  path.posix.join("orgs", organizationId, "companies", companyId, logoFilename(mime));

export const orgLogoPublicPath = (organizationId: string) => `/uploads/orgs/${organizationId}`;

export const companyLogoPublicPath = (organizationId: string, companyId: string) =>
  `/uploads/orgs/${organizationId}/companies/${companyId}`;

export const userAvatarObjectKey = (userId: string, mime: string) =>
  path.posix.join("users", userId, `avatar.${logoExtensionForMime(mime)}`);

export const userAvatarPublicPath = (userId: string) => `/uploads/users/${userId}`;

export const withCacheBust = (url: string) => `${url}?v=${Date.now()}`;

export const joinPublicUrl = (base: string, objectKey: string) => {
  const normalizedBase = base.replace(/\/+$/, "");
  return `${normalizedBase}/${objectKey}`;
};
