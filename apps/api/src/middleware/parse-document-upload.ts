import Busboy from "busboy";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import {
  allowedDocumentMime,
  documentSizeLimitMessage,
  maxDocumentBytes,
} from "../lib/employee-documents.js";
import { verifyDocumentMime } from "../lib/document-mime.js";

export type DocumentUpload = {
  buffer: Buffer;
  mime: string;
  fileName: string;
  documentType: string;
  title: string;
  expiresOn: string;
  verificationStatus: string;
};

export type DocumentUploadRequest = Request & {
  documentUpload?: DocumentUpload;
};

export const DOCUMENT_EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

export const inferDocumentUploadMime = (mimeType: string, filename: string) => {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized && allowedDocumentMime(normalized)) {
    return normalized;
  }
  const ext = path.extname(filename).replace(/^\./, "").toLowerCase();
  return DOCUMENT_EXT_MIME[ext] ?? normalized;
};

export const parseDocumentUpload = (
  req: DocumentUploadRequest,
  res: Response,
  next: NextFunction,
) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    res.status(400).json({ success: false, message: "Choose a document file." });
    return;
  }

  const limit = maxDocumentBytes();
  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: limit },
  });

  let upload:
    | Omit<DocumentUpload, "documentType" | "title" | "expiresOn" | "verificationStatus">
    | undefined;
  const fields: Record<string, string> = {};
  let rejected = false;
  let tooLarge = false;
  let mimeMismatch: string | null = null;

  busboy.on("field", (name, value) => {
    fields[name] = String(value).trim();
  });

  busboy.on("file", (fieldName, stream, info) => {
    if (fieldName !== "document") {
      stream.resume();
      return;
    }

    const mime = inferDocumentUploadMime(info.mimeType, info.filename);
    if (
      !allowedDocumentMime(mime) &&
      !DOCUMENT_EXT_MIME[path.extname(info.filename).replace(/^\./, "").toLowerCase()]
    ) {
      // Still buffer if extension unknown — magic-byte check decides later when possible.
      if (!mime) {
        rejected = true;
        stream.resume();
        return;
      }
    }
    if (mime && !allowedDocumentMime(mime) && mime !== "application/zip") {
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
        const buffer = Buffer.concat(chunks);
        const verified = verifyDocumentMime(buffer, mime || "");
        if (!verified.ok) {
          mimeMismatch = verified.message;
          return;
        }
        upload = {
          buffer,
          mime: verified.mime,
          fileName: info.filename || "document",
        };
      }
    });
  });

  busboy.on("error", () => {
    res.status(400).json({ success: false, message: "Could not read document upload." });
  });

  busboy.on("finish", () => {
    if (tooLarge) {
      res.status(400).json({ success: false, message: documentSizeLimitMessage() });
      return;
    }
    if (rejected) {
      res.status(400).json({
        success: false,
        message: "Document must be a PDF, DOCX, JPG, or PNG.",
      });
      return;
    }
    if (mimeMismatch) {
      res.status(400).json({ success: false, message: mimeMismatch });
      return;
    }
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }
    req.documentUpload = {
      ...upload,
      documentType: fields.documentType || "other",
      title: fields.title || "",
      expiresOn: fields.expiresOn || "",
      verificationStatus: fields.verificationStatus || "",
    };
    next();
  });

  req.pipe(busboy);
};
