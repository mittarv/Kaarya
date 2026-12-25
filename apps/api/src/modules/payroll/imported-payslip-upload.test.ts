import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer as readAll } from "node:stream/consumers";
import { PassThrough } from "node:stream";
import { ZipArchive } from "archiver";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  expandImportedPayslipFiles,
  IMPORTED_PAYSLIP_MAX_BATCH_BYTES,
  IMPORTED_PAYSLIP_MAX_FILE_BYTES,
  parseImportedPayslipUpload,
  type ImportedPayslipUploadRequest,
} from "./imported-payslip-upload.js";

const app = express();
app.post(
  "/",
  parseImportedPayslipUpload({ maxFiles: 5 }),
  (req: ImportedPayslipUploadRequest, res) => {
    res.json({ sizes: req.importedPayslipUpload!.files.map((file) => file.buffer.length) });
  },
);
const server = createServer(app);
let url = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
});
afterAll(() => {
  server.close();
});

const send = async (name: string, size: number) => {
  const body = new FormData();
  body.append("file", new Blob([new Uint8Array(size)]), name);
  const res = await fetch(url, { method: "POST", body });
  return { status: res.status, body: await res.json() };
};

const zipOf = async (sizes: number[]) => {
  const zip = new ZipArchive({ zlib: { level: 1 } });
  const content = readAll(zip.pipe(new PassThrough()));
  sizes.forEach((size, index) => zip.append(Buffer.alloc(size), { name: `${index}.pdf` }));
  await zip.finalize();
  return [{ fileName: "payslips.zip", buffer: await content }];
};

// ZIP entries are handled one at a time, which is slow while CI runs other test files.
describe("payslip upload limits", { timeout: 30_000 }, () => {
  it("refuses a PDF over 10 MB instead of cutting it off", async () => {
    expect(await send("a.pdf", IMPORTED_PAYSLIP_MAX_FILE_BYTES)).toEqual({
      status: 200,
      body: { sizes: [IMPORTED_PAYSLIP_MAX_FILE_BYTES] },
    });
    expect(await send("a.pdf", IMPORTED_PAYSLIP_MAX_FILE_BYTES + 1)).toMatchObject({
      status: 400,
      body: { message: "Each payslip must be 10 MB or smaller." },
    });
  });

  it("accepts a ZIP up to 50 MB", async () => {
    expect(await send("a.zip", IMPORTED_PAYSLIP_MAX_BATCH_BYTES)).toEqual({
      status: 200,
      body: { sizes: [IMPORTED_PAYSLIP_MAX_BATCH_BYTES] },
    });
    expect(await send("a.zip", IMPORTED_PAYSLIP_MAX_BATCH_BYTES + 1)).toMatchObject({
      status: 400,
      body: { message: "Upload at most 50 MB at a time." },
    });
  });

  it("limits the number of PDFs in a ZIP", async () => {
    expect(await expandImportedPayslipFiles(await zipOf(Array(100).fill(10)))).toHaveLength(100);
    await expect(expandImportedPayslipFiles(await zipOf(Array(101).fill(10)))).rejects.toThrow(
      "Upload at most 100 payslips at a time.",
    );
  });

  it("limits the unpacked size of a ZIP", async () => {
    const full = IMPORTED_PAYSLIP_MAX_FILE_BYTES;
    await expect(expandImportedPayslipFiles(await zipOf([full + 1]))).rejects.toThrow(
      "Each payslip must be 10 MB or smaller.",
    );
    await expect(expandImportedPayslipFiles(await zipOf(Array(6).fill(full)))).rejects.toThrow(
      "Upload at most 50 MB at a time.",
    );
  });
});
