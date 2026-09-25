import { randomUUID } from "node:crypto";
import path from "node:path";
import Busboy from "busboy";
import type { NextFunction, Request, Response } from "express";
import { allowedDocumentMime, maxDocumentBytes } from "../../lib/employee-documents.js";

export type ReceiptUpload = {
  buffer: Buffer;
  mime: string;
  fileName: string;
};

export type ReceiptUploadRequest = Request & {
  receiptUpload?: ReceiptUpload;
};

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

const inferMime = (mimeType: string, filename: string) => {
  const normalized = mimeType.trim().toLowerCase();
  if (
    normalized &&
    allowedDocumentMime(normalized) &&
    normalized !== "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  ) {
    return normalized;
  }
  const ext = path.extname(filename).replace(/^\./, "").toLowerCase();
  return EXT_MIME[ext] ?? normalized;
};

export const parseReceiptUpload = (
  req: ReceiptUploadRequest,
  res: Response,
  next: NextFunction,
) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    res.status(400).json({ success: false, message: "Choose a receipt file." });
    return;
  }

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: maxDocumentBytes },
  });

  let upload: ReceiptUpload | undefined;
  let rejected = false;
  let tooLarge = false;

  busboy.on("file", (fieldName, stream, info) => {
    if (fieldName !== "receipt" && fieldName !== "document") {
      stream.resume();
      return;
    }
    const mime = inferMime(info.mimeType, info.filename);
    if (!allowedDocumentMime(mime) || mime.includes("wordprocessingml")) {
      rejected = true;
      stream.resume();
      return;
    }
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("limit", () => {
      tooLarge = true;
    });
    stream.on("end", () => {
      if (!tooLarge && chunks.length > 0) {
        upload = {
          buffer: Buffer.concat(chunks),
          mime,
          fileName: info.filename || "receipt",
        };
      }
    });
  });

  busboy.on("error", () => {
    res.status(400).json({ success: false, message: "Could not read receipt upload." });
  });

  busboy.on("finish", () => {
    if (tooLarge) {
      res.status(400).json({ success: false, message: "Receipt must be under 10 MB." });
      return;
    }
    if (rejected) {
      res.status(400).json({
        success: false,
        message: "Receipt must be a PDF, JPG, or PNG.",
      });
      return;
    }
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a receipt file." });
      return;
    }
    req.receiptUpload = upload;
    next();
  });

  req.pipe(busboy);
};

export const receiptStorageKeyFor = (fileName: string) => {
  const ext = path.extname(fileName).replace(/^\./, "").toLowerCase() || "bin";
  return `${randomUUID()}.${ext}`;
};
