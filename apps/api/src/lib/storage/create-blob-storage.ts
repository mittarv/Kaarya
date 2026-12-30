import path from "node:path";
import { pipeline } from "node:stream/promises";
import type { Response } from "express";
import { logger } from "../logger.js";
import { createLocalBlobStorage } from "./local-blob-storage.js";
import { createS3BlobStorage } from "./s3-blob-storage.js";
import { parseStorageConfig } from "./storage-env.js";
import type { BlobStorage, StorageConfig, StoredFile } from "./types.js";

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
const fromBucketOrVolume = async <T>(read: (storage: BlobStorage) => Promise<T>) => {
  try {
    return await read(getBlobStorage());
  } catch (error) {
    if (process.env.STORAGE_DRIVER !== "s3" || !isMissingStorageObject(error)) throw error;
    const legacyStorage = createLocalBlobStorage({
      driver: "local",
      uploadRoot: path.resolve(process.env.UPLOAD_ROOT || "uploads"),
    });
    return read(legacyStorage);
  }
};

export const readStoredUpload = (objectKey: string) =>
  fromBucketOrVolume((storage) => storage.getObject(objectKey));

export const openStoredUpload = (objectKey: string) =>
  fromBucketOrVolume((storage) => storage.openObject(objectKey));

/**
 * Passes the file on as it arrives, so the browser starts at once and memory stays flat.
 * Work to await once the file is known to exist goes in `beforeSending`: until the response
 * starts, a failure there or in the file closes the file and is thrown.
 */
export const sendStoredFile = async (
  res: Response,
  file: StoredFile,
  beforeSending?: () => Promise<unknown>,
) => {
  // Without a listener, a storage error during that wait would crash the process.
  file.stream.on("error", () => undefined);
  try {
    await beforeSending?.();
    if (file.stream.errored) throw file.stream.errored;
    if (file.size !== undefined) res.setHeader("Content-Length", String(file.size));
  } catch (error) {
    file.stream.destroy();
    // The error reply is JSON, not this file.
    res.removeHeader("Content-Type");
    res.removeHeader("Content-Disposition");
    throw error;
  }
  try {
    await pipeline(file.stream, res);
  } catch (error) {
    // The headers have gone, and `pipeline` has already closed the connection.
    if ((error as NodeJS.ErrnoException).code !== "ERR_STREAM_PREMATURE_CLOSE") {
      logger.warn({ err: error }, "Could not finish sending a stored file");
    }
  }
};

/** Test helper — reset the module-level singleton between cases. */
export const resetBlobStorageForTests = () => {
  cachedStorage = null;
  cachedConfigKey = null;
};
