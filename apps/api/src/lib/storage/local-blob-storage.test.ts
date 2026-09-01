import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { createLocalBlobStorage } from "./local-blob-storage.js";
import { employeeDocumentObjectKey } from "./document-keys.js";

describe("local blob storage", () => {
  it("stores employee document blobs under orgs/{org}/employees/{member}/", async () => {
    const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "hrms-blob-"));
    const storage = createLocalBlobStorage({ driver: "local", uploadRoot: tempRoot });
    const objectKey = employeeDocumentObjectKey("org-1", "member-1", "abc.pdf");
    const buffer = Buffer.from("%PDF-1.4 test");

    await storage.putObject(objectKey, buffer, "application/pdf");
    const readBack = await storage.getObject(objectKey);
    expect(readBack.equals(buffer)).toBe(true);

    const filePath = path.join(tempRoot, "orgs", "org-1", "employees", "member-1", "abc.pdf");
    await expect(fs.access(filePath)).resolves.toBeUndefined();

    await storage.deleteObject(objectKey);
    await expect(fs.access(filePath)).rejects.toThrow();

    await fs.rm(tempRoot, { recursive: true, force: true });
  });
});
