import { createLocalLogoStorage } from "./local-logo-storage.js";
import { isInlineLogoUrl, parseInlineLogoDataUrl } from "./logo-mime.js";
import { createS3LogoStorage } from "./s3-logo-storage.js";
import { parseStorageConfig } from "./storage-env.js";
import type { LogoStorage, StorageConfig } from "./types.js";

let cachedStorage: LogoStorage | null = null;
let cachedConfigKey: string | null = null;

const configCacheKey = (config: StorageConfig) => {
  if (config.driver === "local") {
    return `local:${config.uploadRoot}`;
  }

  return [
    "s3",
    config.bucket,
    config.region,
    config.endpoint ?? "",
    config.publicUrlBase,
    String(config.forcePathStyle),
  ].join("|");
};

export const createLogoStorage = (
  config: StorageConfig = parseStorageConfig(process.env),
): LogoStorage => {
  if (config.driver === "local") {
    return createLocalLogoStorage(config);
  }

  return createS3LogoStorage(config);
};

export const getLogoStorage = (): LogoStorage => {
  const config = parseStorageConfig(process.env);
  const key = configCacheKey(config);
  if (!cachedStorage || cachedConfigKey !== key) {
    cachedStorage = createLogoStorage(config);
    cachedConfigKey = key;
  }
  return cachedStorage;
};

/** PNG or JPEG bytes of an entity logo, or null when it is missing, unreadable or another format. */
export const loadOrgRasterLogo = async (organizationId: string, url: string) => {
  try {
    if (isInlineLogoUrl(url)) {
      const { mime, buffer } = parseInlineLogoDataUrl(url);
      return mime === "image/png" || mime === "image/jpeg" ? buffer : null;
    }
    return await getLogoStorage().readOrgRasterLogo(organizationId, url);
  } catch {
    return null;
  }
};

/** Test helper — reset the module-level singleton between cases. */
export const resetLogoStorageForTests = () => {
  cachedStorage = null;
  cachedConfigKey = null;
};
