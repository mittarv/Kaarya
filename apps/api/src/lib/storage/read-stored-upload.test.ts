import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { employeeDocumentObjectKey } from "./document-keys.js";
import { createLocalBlobStorage } from "./local-blob-storage.js";
import {
  openStoredUpload,
  readStoredUpload,
  resetBlobStorageForTests,
  sendStoredFile,
} from "./create-blob-storage.js";

const { getObject, openObject } = vi.hoisted(() => ({ getObject: vi.fn(), openObject: vi.fn() }));
vi.mock("./s3-blob-storage.js", () => ({
  createS3BlobStorage: () => ({ getObject, openObject }),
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

  it("opens a pre-migration file from the volume when the bucket has no copy", async () => {
    openObject.mockRejectedValue(Object.assign(new Error("Missing"), { name: "NoSuchKey" }));
    const file = await openStoredUpload(key);
    expect(file.size).toBe(legacyPdf.length);
    await expect(buffer(file.stream)).resolves.toEqual(legacyPdf);
    await expect(
      openStoredUpload(employeeDocumentObjectKey("org-1", "employee-2", "legacy.pdf")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("closes the connection, without throwing, when a file breaks off half way", async () => {
    const broken = Readable.from(
      (async function* () {
        yield Buffer.from("half");
        throw new Error("Bucket went away");
      })(),
    );
    const res = Object.assign(new Writable({ write: (_chunk, _encoding, done) => done() }), {
      setHeader: vi.fn(),
    });
    await expect(sendStoredFile(res as never, { stream: broken, size: 8 })).resolves.toBe(
      undefined,
    );
    expect(res.destroyed).toBe(true);
    expect(res.writableFinished).toBe(false);
  });
});
