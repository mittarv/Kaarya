import type { Request } from "express";
import Busboy from "busboy";
import type { NextFunction, Response } from "express";
import { allowedDocumentMime } from "../../lib/employee-documents.js";
import {
  documentStorageKeyFor,
  singleDocumentUpload,
  type SingleDocumentUpload,
} from "../../lib/single-document-upload.js";

export type ReceiptUpload = SingleDocumentUpload;

export type ReceiptUploadRequest = Request & {
  receiptUpload?: ReceiptUpload;
  receiptUploads?: ReceiptUpload[];
};

export const parseReceiptUploads = (
  req: ReceiptUploadRequest,
  res: Response,
  next: NextFunction,
) => {
  if (!(req.headers["content-type"] || "").toLowerCase().includes("multipart/form-data")) {
    res.status(400).json({ success: false, message: "Choose at least one receipt file." });
    return;
  }
  const maxBytes = 5 * 1024 * 1024;
  const busboy = Busboy({ headers: req.headers, limits: { files: 10, fileSize: maxBytes } });
  const uploads: ReceiptUpload[] = [];
  let tooLarge = false;
  let tooMany = false;
  let rejected = false;
  let parserErrored = false;
  busboy.on("filesLimit", () => {
    tooMany = true;
  });
  busboy.on("file", (fieldName, stream, info) => {
    if (fieldName !== "receipt" && fieldName !== "document") {
      stream.resume();
      return;
    }
    const mime = info.mimeType.toLowerCase();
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
      if (!stream.truncated && chunks.length) {
        uploads.push({ buffer: Buffer.concat(chunks), mime, fileName: info.filename || "receipt" });
      }
    });
  });
  busboy.on("error", () => {
    parserErrored = true;
    if (!res.headersSent) {
      res.status(400).json({ success: false, message: "Could not read receipt upload." });
    }
  });
  busboy.on("finish", () => {
    if (parserErrored || res.headersSent) return;
    if (tooLarge) {
      res.status(400).json({ success: false, message: "Each receipt must be 5 MB or smaller." });
      return;
    }
    if (tooMany) {
      res.status(400).json({ success: false, message: "Upload up to 10 receipts at a time." });
      return;
    }
    if (rejected) {
      res.status(400).json({ success: false, message: "Receipts must be PDF, JPG, or PNG files." });
      return;
    }
    if (!uploads.length) {
      res.status(400).json({ success: false, message: "Choose at least one receipt file." });
      return;
    }
    req.receiptUploads = uploads;
    next();
  });
  req.pipe(busboy);
};

export const parseReceiptUpload = singleDocumentUpload<ReceiptUploadRequest>({
  fieldNames: ["receipt", "document"],
  noun: "receipt",
  maxBytes: 5 * 1024 * 1024,
  attach: (req, upload) => {
    req.receiptUpload = upload;
  },
});

export const receiptStorageKeyFor = documentStorageKeyFor;
