import Busboy from "busboy";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import { allowedDocumentMime, maxDocumentBytes } from "../lib/employee-documents.js";

export type DocumentUpload = {
  buffer: Buffer;
  mime: string;
  fileName: string;
  documentType: string;
  title: string;
  expiresOn: string;
  verificationStatus: string;
  identityDocumentType: string;
  otherDocumentType: string;
  documentNumber: string;
  issuingCountry: string;
};

export type DocumentUploadRequest = Request & {
  documentUpload?: DocumentUpload;
};

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

const inferMime = (mimeType: string, filename: string) => {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized && allowedDocumentMime(normalized)) {
    return normalized;
  }
  const ext = path.extname(filename).replace(/^\./, "").toLowerCase();
  return EXT_MIME[ext] ?? normalized;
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

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: maxDocumentBytes },
  });

  let upload:
    | Omit<
        DocumentUpload,
        | "documentType"
        | "title"
        | "expiresOn"
        | "verificationStatus"
        | "identityDocumentType"
        | "otherDocumentType"
        | "documentNumber"
        | "issuingCountry"
      >
    | undefined;
  const fields: Record<string, string> = {};
  let rejected = false;
  let tooLarge = false;

  busboy.on("field", (name, value) => {
    fields[name] = String(value).trim();
  });

  busboy.on("file", (fieldName, stream, info) => {
    if (fieldName !== "document") {
      stream.resume();
      return;
    }

    const mime = inferMime(info.mimeType, info.filename);
    if (!allowedDocumentMime(mime)) {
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
      res.status(400).json({ success: false, message: "Document must be under 10 MB." });
      return;
    }
    if (rejected) {
      res.status(400).json({
        success: false,
        message: "Document must be a PDF, DOCX, JPG, or PNG.",
      });
      return;
    }
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a document file." });
      return;
    }
    req.documentUpload = {
      ...upload,
      documentType: fields.documentType || "",
      title: fields.title || "",
      expiresOn: fields.expiresOn || "",
      verificationStatus: fields.verificationStatus || "",
      identityDocumentType: fields.identityDocumentType || "",
      otherDocumentType: fields.identityDocumentOtherType || fields.otherDocumentType || "",
      documentNumber: fields.documentNumber || "",
      issuingCountry: fields.issuingCountry || "",
    };
    next();
  });

  req.pipe(busboy);
};
