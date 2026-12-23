import { createWriteStream } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ZipArchive } from "archiver";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetBlobStorageForTests } from "../../lib/storage/create-blob-storage.js";
import { taxDocumentObjectKey } from "../../lib/storage/document-keys.js";
import { deleteStagedFiles, stageForm16Files } from "./form16-upload.js";

const pdf = (label: string) => Buffer.from(`%PDF-1.4\n% ${label}\n%%EOF\n`);

const writeZip = async (target: string, entries: Array<{ name: string; data: Buffer }>) => {
  const archive = new ZipArchive();
  const out = createWriteStream(target);
  const done = new Promise<void>((resolve, reject) => {
    out.on("close", () => resolve());
    archive.on("error", reject);
  });
  archive.pipe(out);
  for (const entry of entries) archive.append(entry.data, { name: entry.name });
  await archive.finalize();
  await done;
};

describe("staging Form 130 uploads", () => {
  let root: string;
  let uploadRoot: string;
  const previous = { driver: process.env.STORAGE_DRIVER, root: process.env.UPLOAD_ROOT };

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "form16-test-"));
    uploadRoot = path.join(root, "uploads");
    process.env.STORAGE_DRIVER = "local";
    process.env.UPLOAD_ROOT = uploadRoot;
    resetBlobStorageForTests();
  });

  afterEach(async () => {
    process.env.STORAGE_DRIVER = previous.driver;
    process.env.UPLOAD_ROOT = previous.root;
    resetBlobStorageForTests();
    await fs.rm(root, { recursive: true, force: true });
  });

  it("expands a ZIP, skips folders and macOS metadata, and rejects bad entries", async () => {
    const zipPath = path.join(root, "batch.zip");
    await writeZip(zipPath, [
      { name: "ABCDE1234F_2025-26.pdf", data: pdf("one") },
      { name: "nested/EMP-0042_Form16.pdf", data: pdf("two") },
      { name: "__MACOSX/._ABCDE1234F_2025-26.pdf", data: Buffer.from("junk") },
      { name: ".DS_Store", data: Buffer.from("junk") },
      { name: "readme.txt", data: Buffer.from("hello") },
      { name: "fake.pdf", data: Buffer.from("not really a pdf") },
      { name: "huge.pdf", data: Buffer.alloc(5 * 1024 * 1024 + 1, 0x20) },
    ]);
    const size = (await fs.stat(zipPath)).size;

    const staged = await stageForm16Files("org-1", [
      { fileName: "batch.zip", tempPath: zipPath, size },
    ]);

    expect(staged.map((row) => [row.fileName, row.problem === null])).toEqual([
      ["ABCDE1234F_2025-26.pdf", true],
      ["EMP-0042_Form16.pdf", true],
      ["readme.txt", false],
      ["fake.pdf", false],
      ["huge.pdf", false],
    ]);
    const stored = staged.filter((row) => row.storageKey);
    expect(stored).toHaveLength(2);
    const saved = await fs.readFile(
      path.join(uploadRoot, taxDocumentObjectKey("org-1", stored[0].storageKey!)),
    );
    expect(saved.toString()).toContain("% one");

    await deleteStagedFiles("org-1", staged);
    await expect(
      fs.access(path.join(uploadRoot, taxDocumentObjectKey("org-1", stored[0].storageKey!))),
    ).rejects.toThrow();
  });

  it("stages loose PDFs and rejects a corrupt ZIP", async () => {
    const loose = path.join(root, "loose.upload");
    await fs.writeFile(loose, pdf("loose"));
    const staged = await stageForm16Files("org-1", [
      { fileName: "PQRSX9876Z.pdf", tempPath: loose, size: (await fs.stat(loose)).size },
    ]);
    expect(staged).toHaveLength(1);
    expect(staged[0].problem).toBeNull();

    const broken = path.join(root, "broken.upload");
    await fs.writeFile(broken, "this is not a zip");
    await expect(
      stageForm16Files("org-1", [{ fileName: "batch.zip", tempPath: broken, size: 17 }]),
    ).rejects.toMatchObject({ code: "form16_bad_zip" });
  });
});
