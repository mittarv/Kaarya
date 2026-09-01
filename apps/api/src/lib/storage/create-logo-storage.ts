import { createLocalLogoStorage } from "./local-logo-storage.js";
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

/** Test helper — reset the module-level singleton between cases. */
export const resetLogoStorageForTests = () => {
  cachedStorage = null;
  cachedConfigKey = null;
};
