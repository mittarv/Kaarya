import { createLocalBlobStorage } from "./local-blob-storage.js";
import { createS3BlobStorage } from "./s3-blob-storage.js";
import { parseStorageConfig } from "./storage-env.js";
import type { BlobStorage, StorageConfig } from "./types.js";

let cachedStorage: BlobStorage | null = null;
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

export const createBlobStorage = (
  config: StorageConfig = parseStorageConfig(process.env),
): BlobStorage => {
  if (config.driver === "local") {
    return createLocalBlobStorage(config);
  }

  return createS3BlobStorage(config);
};

export const getBlobStorage = (): BlobStorage => {
  const config = parseStorageConfig(process.env);
  const key = configCacheKey(config);
  if (!cachedStorage || cachedConfigKey !== key) {
    cachedStorage = createBlobStorage(config);
    cachedConfigKey = key;
  }
  return cachedStorage;
};

/** Test helper — reset the module-level singleton between cases. */
export const resetBlobStorageForTests = () => {
  cachedStorage = null;
  cachedConfigKey = null;
};
