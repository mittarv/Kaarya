import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import Busboy from "busboy";
import type { NextFunction, Response } from "express";
import yauzl from "yauzl";
import { HttpError } from "../../lib/errors.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { taxDocumentObjectKey } from "../../lib/storage/document-keys.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  FORM16_MAX_BATCH_BYTES,
  FORM16_MAX_BATCH_FILES,
  FORM16_MAX_FILE_BYTES,
  pdfProblem,
} from "./form16.rules.js";

type ReceivedFile = { fileName: string; tempPath: string; size: number };

export type Form16UploadRequest = AuthedRequest & {
  form16Upload?: { fields: Record<string, string>; files: ReceivedFile[]; tempDir: string };
};

/** A file from the upload (or from inside a ZIP), stored privately unless it was rejected. */
export type StagedForm16File = {
  fileName: string;
  size: number;
  storageKey: string | null;
  problem: string | null;
};

const cleanFileName = (value: string) =>
  Array.from(path.posix.basename(value.replaceAll("\\", "/")))
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint > 0x1f && codePoint !== 0x7f;
    })
    .join("")
    .trim()
    .slice(0, 255) || "file.pdf";

const tooMany = () =>
  new HttpError(
    400,
    "form16_too_many_files",
    `Upload at most ${FORM16_MAX_BATCH_FILES.toLocaleString("en-IN")} files at a time.`,
  );

const tooLarge = () =>
  new HttpError(400, "form16_upload_too_large", "Upload at most 500 MB at a time.");

/**
 * Streams every file part to a temporary folder, so a 500 MB ZIP or a thousand PDFs
 * never sit in memory together. The handler must call `discardForm16Upload` when done.
 */
export const parseForm16Upload =
  (options: { maxFiles: number }) =>
  (req: Form16UploadRequest, res: Response, next: NextFunction) => {
    const contentType = req.headers["content-type"] || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      res.status(400).json({ success: false, message: "Choose a PDF or ZIP file to upload." });
      return;
    }

    void mkdtemp(path.join(os.tmpdir(), "form16-")).then((tempDir) => {
      const fields: Record<string, string> = {};
      const files: ReceivedFile[] = [];
      const writes: Promise<void>[] = [];
      let failure: HttpError | null = null;
      let totalBytes = 0;

      const fail = (error: HttpError) => {
        failure ??= error;
      };

      const busboy = Busboy({
        headers: req.headers,
        defParamCharset: "utf8",
        limits: {
          files: options.maxFiles,
          fileSize: FORM16_MAX_BATCH_BYTES,
          fields: 20,
          fieldSize: 2048,
        },
      });

      busboy.on("field", (name, value) => {
        fields[name] = value;
      });

      busboy.on("file", (_field, stream, info) => {
        if (failure) {
          stream.resume();
          return;
        }
        const entry: ReceivedFile = {
          fileName: cleanFileName(info.filename || "file.pdf"),
          tempPath: path.join(tempDir, `${files.length}.upload`),
          size: 0,
        };
        files.push(entry);
        const out = createWriteStream(entry.tempPath);
        writes.push(
          new Promise<void>((resolve) => {
            out.on("close", () => resolve());
            out.on("error", () => {
              fail(new HttpError(400, "form16_upload_failed", "Could not read the upload."));
              resolve();
            });
          }),
        );
        // Past a limit the rest of the body is drained and dropped rather than stored.
        stream.on("data", (chunk: Buffer) => {
          entry.size += chunk.length;
          totalBytes += chunk.length;
          if (totalBytes > FORM16_MAX_BATCH_BYTES) fail(tooLarge());
          if (failure) return;
          if (!out.write(chunk)) {
            stream.pause();
            out.once("drain", () => stream.resume());
          }
        });
        stream.on("limit", () => fail(tooLarge()));
        stream.on("end", () => out.end());
        stream.on("error", () => {
          fail(new HttpError(400, "form16_upload_failed", "Could not read the upload."));
          out.end();
        });
      });

      busboy.on("filesLimit", () => fail(tooMany()));

      const finish = async (error?: HttpError) => {
        await Promise.allSettled(writes);
        const problem = error ?? failure;
        if (problem) {
          await rm(tempDir, { recursive: true, force: true });
          if (!res.headersSent) {
            res
              .status(problem.status)
              .json({ success: false, code: problem.code, message: problem.message });
          }
          return;
        }
        if (files.length === 0) {
          await rm(tempDir, { recursive: true, force: true });
          res.status(400).json({ success: false, message: "Choose a PDF or ZIP file to upload." });
          return;
        }
        req.form16Upload = { fields, files, tempDir };
        next();
      };

      busboy.on("error", () => {
        void finish(new HttpError(400, "form16_upload_failed", "Could not read the upload."));
      });
      busboy.on("close", () => {
        void finish();
      });

      req.pipe(busboy);
    }, next);
  };

export const discardForm16Upload = async (req: Form16UploadRequest) => {
  if (req.form16Upload) {
    await rm(req.form16Upload.tempDir, { recursive: true, force: true });
  }
};

const stage = async (
  organizationId: string,
  fileName: string,
  buffer: Buffer | null,
  size: number,
): Promise<StagedForm16File> => {
  const problem = pdfProblem(fileName, buffer, size);
  if (problem || !buffer) {
    return { fileName, size, storageKey: null, problem: problem ?? "The file is empty." };
  }
  const storageKey = `${randomUUID()}.pdf`;
  await getBlobStorage().putObject(
    taxDocumentObjectKey(organizationId, storageKey),
    buffer,
    "application/pdf",
  );
  return { fileName, size, storageKey, problem: null };
};

const openZip = (zipPath: string) =>
  new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true, autoClose: true }, (error, zip) => {
      if (error || !zip) reject(error ?? new Error("Could not open ZIP."));
      else resolve(zip);
    });
  });

const readEntry = (zip: yauzl.ZipFile, entry: yauzl.Entry) =>
  new Promise<Buffer>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ?? new Error("Could not read ZIP entry."));
        return;
      }
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("error", reject);
      stream.on("end", () => resolve(Buffer.concat(chunks)));
    });
  });

const skippedZipEntry = (name: string) => {
  const base = path.posix.basename(name);
  return name.endsWith("/") || name.startsWith("__MACOSX/") || base.startsWith(".");
};

type Budget = { files: number; bytes: number };

const expandZip = async (
  organizationId: string,
  zipPath: string,
  budget: Budget,
  staged: StagedForm16File[],
) => {
  let zip: yauzl.ZipFile;
  try {
    zip = await openZip(zipPath);
  } catch {
    throw new HttpError(400, "form16_bad_zip", "The ZIP file could not be opened.");
  }
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const stop = (error?: unknown) => {
      if (settled) return;
      settled = true;
      zip.close();
      if (error) reject(error);
      else resolve();
    };
    zip.on("error", () =>
      stop(new HttpError(400, "form16_bad_zip", "The ZIP file could not be read.")),
    );
    zip.on("end", () => stop());
    zip.on("entry", (entry: yauzl.Entry) => {
      void (async () => {
        if (skippedZipEntry(entry.fileName)) return;
        budget.files += 1;
        budget.bytes += entry.uncompressedSize;
        if (budget.files > FORM16_MAX_BATCH_FILES) throw tooMany();
        if (budget.bytes > FORM16_MAX_BATCH_BYTES) throw tooLarge();
        const fileName = cleanFileName(entry.fileName);
        if (entry.isEncrypted()) {
          staged.push({
            fileName,
            size: entry.uncompressedSize,
            storageKey: null,
            problem: "Encrypted ZIP entries are not supported. Password-protected PDFs are fine.",
          });
          return;
        }
        if (!/\.pdf$/i.test(fileName) || entry.uncompressedSize > FORM16_MAX_FILE_BYTES) {
          staged.push(await stage(organizationId, fileName, null, entry.uncompressedSize));
          return;
        }
        let buffer: Buffer;
        try {
          buffer = await readEntry(zip, entry);
        } catch {
          staged.push({
            fileName,
            size: entry.uncompressedSize,
            storageKey: null,
            problem: "The file could not be extracted from the ZIP.",
          });
          return;
        }
        staged.push(await stage(organizationId, fileName, buffer, buffer.length));
      })().then(
        () => {
          if (!settled) zip.readEntry();
        },
        (error) => stop(error),
      );
    });
    zip.readEntry();
  });
};

/**
 * Turns the received files into staged PDFs. ZIPs are expanded; anything that is not a
 * readable PDF up to 5 MB comes back with a `problem` instead of a storage key.
 */
export const stageForm16Files = async (
  organizationId: string,
  received: ReceivedFile[],
): Promise<StagedForm16File[]> => {
  const staged: StagedForm16File[] = [];
  const budget: Budget = { files: 0, bytes: 0 };
  try {
    for (const file of received) {
      if (/\.zip$/i.test(file.fileName)) {
        await expandZip(organizationId, file.tempPath, budget, staged);
        continue;
      }
      budget.files += 1;
      budget.bytes += file.size;
      if (budget.files > FORM16_MAX_BATCH_FILES) throw tooMany();
      if (budget.bytes > FORM16_MAX_BATCH_BYTES) throw tooLarge();
      const size = (await stat(file.tempPath)).size;
      const buffer =
        size > 0 && size <= FORM16_MAX_FILE_BYTES && /\.pdf$/i.test(file.fileName)
          ? await readFile(file.tempPath)
          : null;
      staged.push(await stage(organizationId, file.fileName, buffer, size));
    }
  } catch (error) {
    await deleteStagedFiles(organizationId, staged);
    throw error;
  }
  return staged;
};

export const deleteStagedFiles = async (
  organizationId: string,
  files: Array<{ storageKey: string | null }>,
) => {
  const storage = getBlobStorage();
  await Promise.allSettled(
    files
      .filter((file) => file.storageKey)
      .map((file) => storage.deleteObject(taxDocumentObjectKey(organizationId, file.storageKey!))),
  );
};
