import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employeeDocumentObjectKey } from "./document-keys.js";
import { createLocalBlobStorage } from "./local-blob-storage.js";
import { readStoredUpload, resetBlobStorageForTests } from "./create-blob-storage.js";

const getObject = vi.hoisted(() => vi.fn());
vi.mock("./s3-blob-storage.js", () => ({
  createS3BlobStorage: () => ({ getObject }),
}));

describe("stored upload reads", () => {
  const key = employeeDocumentObjectKey("org-1", "employee-1", "legacy.pdf");
  const legacyPdf = Buffer.from("%PDF-1.4 legacy file");
  let uploadRoot: string;

  beforeEach(async () => {
    getObject.mockReset();
    uploadRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hrms-legacy-uploads-"));
    vi.stubEnv("UPLOAD_ROOT", uploadRoot);
    vi.stubEnv("STORAGE_DRIVER", "s3");
    vi.stubEnv("S3_BUCKET", "test-bucket");
    vi.stubEnv("S3_REGION", "test-region");
    vi.stubEnv("S3_PUBLIC_URL_BASE", "https://assets.example.test");
    vi.stubEnv("S3_ACCESS_KEY_ID", "test-key");
    vi.stubEnv("S3_SECRET_ACCESS_KEY", "test-secret");
    resetBlobStorageForTests();

    await createLocalBlobStorage({ driver: "local", uploadRoot }).putObject(
      key,
      legacyPdf,
      "application/pdf",
    );
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    resetBlobStorageForTests();
    await fs.rm(uploadRoot, { recursive: true, force: true });
  });

  it("uses the current bucket copy when available", async () => {
    const newPdf = Buffer.from("%PDF-1.4 current file");
    getObject.mockResolvedValue(newPdf);
    await expect(readStoredUpload(key)).resolves.toEqual(newPdf);
    expect(getObject).toHaveBeenCalledWith(key);
  });

  it("reads a pre-migration file from the same entity and employee path", async () => {
    getObject.mockRejectedValue(Object.assign(new Error("Missing"), { name: "NoSuchKey" }));
    await expect(readStoredUpload(key)).resolves.toEqual(legacyPdf);
    await expect(
      readStoredUpload(employeeDocumentObjectKey("org-1", "employee-2", "legacy.pdf")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("surfaces a bucket failure even when a legacy copy exists", async () => {
    const denied = Object.assign(new Error("Access denied"), { name: "AccessDenied" });
    getObject.mockRejectedValue(denied);
    await expect(readStoredUpload(key)).rejects.toBe(denied);
  });
});
