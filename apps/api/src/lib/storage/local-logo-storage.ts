import fs from "node:fs/promises";
import path from "node:path";
import { assertLogoBuffer, logoExtensionForMime } from "./logo-mime.js";
import {
  companyLogoPublicPath,
  orgLogoPublicPath,
  userAvatarPublicPath,
  withCacheBust,
} from "./logo-keys.js";
import type { LocalStorageConfig, LogoStorage } from "./types.js";

const saveLocalLogo = async (
  uploadRoot: string,
  relativeDir: string,
  publicPath: string,
  buffer: Buffer,
  mime: string,
  basename = "logo",
) => {
  assertLogoBuffer(buffer, mime);
  const ext = logoExtensionForMime(mime);
  const dir = path.join(uploadRoot, relativeDir);
  await fs.mkdir(dir, { recursive: true });
  const filename = `${basename}.${ext}`;
  await fs.writeFile(path.join(dir, filename), buffer);
  return withCacheBust(`${publicPath}/${filename}`);
};

export const createLocalLogoStorage = (config: LocalStorageConfig): LogoStorage => {
  const uploadRoot = path.resolve(config.uploadRoot);

  return {
    servesUploadsLocally: () => true,
    localUploadsRoot: uploadRoot,
    saveOrgLogo: (organizationId, buffer, mime) =>
      saveLocalLogo(
        uploadRoot,
        path.join("orgs", organizationId),
        orgLogoPublicPath(organizationId),
        buffer,
        mime,
      ),
    saveCompanyLogo: (organizationId, companyId, buffer, mime) =>
      saveLocalLogo(
        uploadRoot,
        path.join("orgs", organizationId, "companies", companyId),
        companyLogoPublicPath(organizationId, companyId),
        buffer,
        mime,
      ),
    saveUserAvatar: (userId, buffer, mime) =>
      saveLocalLogo(
        uploadRoot,
        path.join("users", userId),
        userAvatarPublicPath(userId),
        buffer,
        mime,
        "avatar",
      ),
  };
};
