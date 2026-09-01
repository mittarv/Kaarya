import path from "node:path";
import { logoExtensionForMime } from "./logo-mime.js";

const logoFilename = (mime: string) => `logo.${logoExtensionForMime(mime)}`;

export const orgLogoObjectKey = (organizationId: string, mime: string) =>
  path.posix.join("orgs", organizationId, logoFilename(mime));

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
