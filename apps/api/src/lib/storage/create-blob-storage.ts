import path from "node:path";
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

export const isMissingStorageObject = (error: unknown) => {
  const details = error as { name?: string; code?: string } | null;
  return (
    details?.code === "ENOENT" || details?.name === "NoSuchKey" || details?.name === "NotFound"
  );
};

/** Resolve files copied to the bucket and older files still on the mounted upload volume. */
export const readStoredUpload = async (objectKey: string) => {
  try {
    return await getBlobStorage().getObject(objectKey);
  } catch (error) {
    if (process.env.STORAGE_DRIVER !== "s3" || !isMissingStorageObject(error)) throw error;
    const legacyStorage = createLocalBlobStorage({
      driver: "local",
      uploadRoot: path.resolve(process.env.UPLOAD_ROOT || "uploads"),
    });
    return legacyStorage.getObject(objectKey);
  }
};

/** Test helper — reset the module-level singleton between cases. */
export const resetBlobStorageForTests = () => {
  cachedStorage = null;
  cachedConfigKey = null;
};
