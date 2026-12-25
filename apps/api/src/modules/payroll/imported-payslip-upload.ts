import path from "node:path";
import Busboy from "busboy";
import type { NextFunction, Response } from "express";
import yauzl from "yauzl";
import { HttpError } from "../../lib/errors.js";
import type { AuthedRequest } from "../../middleware/auth.js";

export const IMPORTED_PAYSLIP_MAX_FILE_BYTES = 10 * 1024 * 1024;
export const IMPORTED_PAYSLIP_MAX_FILES = 100;
export const IMPORTED_PAYSLIP_MAX_BATCH_BYTES = 50 * 1024 * 1024;

export type ImportedPayslipUploadFile = {
  fileName: string;
  buffer: Buffer;
};

export type ImportedPayslipUploadRequest = AuthedRequest & {
  importedPayslipUpload?: {
    fields: Record<string, string>;
    files: ImportedPayslipUploadFile[];
  };
};

const FILE_TOO_LARGE = "Each payslip must be 10 MB or smaller.";
const BATCH_TOO_LARGE = "Upload at most 50 MB at a time.";

const isZip = (fileName: string) => /\.zip$/i.test(fileName);

const cleanFileName = (value: string) =>
  path.posix.basename(value.replaceAll("\\", "/")).trim().slice(0, 255) || "file.pdf";

const readStream = (stream: NodeJS.ReadableStream, limit: number) =>
  new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("too_large"));
        return;
      }
      chunks.push(chunk);
    });
    stream.on("error", reject);
    stream.on("end", () => resolve(Buffer.concat(chunks)));
  });

const openZip = (buffer: Buffer) =>
  new Promise<yauzl.ZipFile>((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (error, zip) => {
      if (error || !zip) reject(error ?? new Error("Could not open ZIP."));
      else resolve(zip);
    });
  });

const readZipEntry = (zip: yauzl.ZipFile, entry: yauzl.Entry) =>
  new Promise<Buffer>((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error || !stream) {
        reject(error ?? new Error("Could not read ZIP entry."));
        return;
      }
      void readStream(stream, IMPORTED_PAYSLIP_MAX_FILE_BYTES).then(resolve, reject);
    });
  });

export const expandImportedPayslipFiles = async (files: ImportedPayslipUploadFile[]) => {
  const expanded: ImportedPayslipUploadFile[] = [];
  let unpackedBytes = 0;
  for (const file of files) {
    if (isZip(file.fileName)) {
      const zip = await openZip(file.buffer);
      await new Promise<void>((resolve, reject) => {
        zip.readEntry();
        zip.on("entry", (entry: yauzl.Entry) => {
          void (async () => {
            const name = cleanFileName(entry.fileName);
            if (
              entry.fileName.endsWith("/") ||
              name.startsWith(".") ||
              entry.fileName.includes("__MACOSX")
            ) {
              zip.readEntry();
              return;
            }
            if (!/\.pdf$/i.test(name)) {
              zip.readEntry();
              return;
            }
            // Checked from the ZIP's own index, before anything is unpacked into memory.
            unpackedBytes += entry.uncompressedSize;
            if (expanded.length >= IMPORTED_PAYSLIP_MAX_FILES) {
              throw new HttpError(
                400,
                "too_many_files",
                `Upload at most ${IMPORTED_PAYSLIP_MAX_FILES} payslips at a time.`,
              );
            }
            if (entry.uncompressedSize > IMPORTED_PAYSLIP_MAX_FILE_BYTES) {
              throw new HttpError(400, "file_too_large", FILE_TOO_LARGE);
            }
            if (unpackedBytes > IMPORTED_PAYSLIP_MAX_BATCH_BYTES) {
              throw new HttpError(400, "batch_too_large", BATCH_TOO_LARGE);
            }
            const buffer = await readZipEntry(zip, entry);
            expanded.push({ fileName: name, buffer });
            zip.readEntry();
          })().catch(reject);
        });
        zip.on("end", () => resolve());
        zip.on("error", reject);
      });
      continue;
    }
    expanded.push({ fileName: cleanFileName(file.fileName), buffer: file.buffer });
  }
  return expanded;
};

export const parseImportedPayslipUpload =
  (options: { maxFiles: number }) =>
  (req: ImportedPayslipUploadRequest, res: Response, next: NextFunction) => {
    const contentType = req.headers["content-type"] || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      res.status(400).json({ success: false, message: "Choose a PDF or ZIP file to upload." });
      return;
    }

    const fields: Record<string, string> = {};
    const files: ImportedPayslipUploadFile[] = [];
    const writes: Promise<void>[] = [];
    let failure: string | null = null;
    let totalBytes = 0;

    const busboy = Busboy({
      headers: req.headers,
      defParamCharset: "utf8",
      // Busboy cuts a file off at its limit, so allow one byte more for readStream to notice.
      limits: { files: options.maxFiles, fileSize: IMPORTED_PAYSLIP_MAX_BATCH_BYTES + 1 },
    });

    busboy.on("field", (name, value) => {
      fields[name] = value;
    });

    busboy.on("file", (_name, stream, info) => {
      const fileName = cleanFileName(info.filename || "file.pdf");
      const zip = isZip(fileName);
      writes.push(
        readStream(stream, zip ? IMPORTED_PAYSLIP_MAX_BATCH_BYTES : IMPORTED_PAYSLIP_MAX_FILE_BYTES)
          .then((buffer) => {
            totalBytes += buffer.length;
            if (totalBytes > IMPORTED_PAYSLIP_MAX_BATCH_BYTES) {
              failure ??= BATCH_TOO_LARGE;
              return;
            }
            files.push({ fileName, buffer });
          })
          .catch(() => {
            failure ??= zip ? BATCH_TOO_LARGE : FILE_TOO_LARGE;
          }),
      );
    });

    busboy.on("filesLimit", () => {
      failure ??= `Upload at most ${options.maxFiles} files at a time.`;
    });
    busboy.on("error", () => {
      failure ??= "Could not read the upload.";
    });
    busboy.on("close", () => {
      void Promise.all(writes).then(() => {
        if (failure) {
          res.status(400).json({ success: false, message: failure });
          return;
        }
        req.importedPayslipUpload = { fields, files };
        next();
      });
    });

    req.pipe(busboy);
  };
