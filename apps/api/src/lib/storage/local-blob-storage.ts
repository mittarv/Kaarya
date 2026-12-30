import fs from "node:fs/promises";
import path from "node:path";
import type { BlobStorage, LocalStorageConfig } from "./types.js";

export const createLocalBlobStorage = (config: LocalStorageConfig): BlobStorage => {
  const uploadRoot = path.resolve(config.uploadRoot);

  const filePathForKey = (objectKey: string) => path.join(uploadRoot, objectKey);

  return {
    putObject: async (objectKey, buffer, _mime) => {
      const filePath = filePathForKey(objectKey);
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      await fs.writeFile(filePath, buffer);
    },
    getObject: async (objectKey) => fs.readFile(filePathForKey(objectKey)),
    openObject: async (objectKey) => {
      const file = await fs.open(filePathForKey(objectKey));
      try {
        const { size } = await file.stat();
        return { stream: file.createReadStream(), size };
      } catch (error) {
        await file.close();
        throw error;
      }
    },
    deleteObject: async (objectKey) => {
      await fs.unlink(filePathForKey(objectKey)).catch(() => undefined);
    },
  };
};
