import path from "node:path";
import { logoExtensionForMime } from "./logo-mime.js";

const logoFilename = (mime: string) => `logo.${logoExtensionForMime(mime)}`;

export const orgLogoObjectKey = (organizationId: string, mime: string) =>
  path.posix.join("orgs", organizationId, logoFilename(mime));

// PDFKit accepts PNG and JPEG. Resolve only app-managed files for the requested
// organization so a branding URL cannot cause a network request or path traversal.
export const orgRasterLogoKey = (organizationId: string, url: string, publicUrlBase: string) => {
  if (!/^[\w-]+$/.test(organizationId)) return null;
  const storedUrl = url.split("?")[0];
  const keys = ["image/png", "image/jpeg"].map((mime) => orgLogoObjectKey(organizationId, mime));
  return keys.find((key) => joinPublicUrl(publicUrlBase, key) === storedUrl) ?? null;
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
