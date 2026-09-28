import Busboy from "busboy";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import {
  allowedDocumentMime,
  documentSizeRangeLabel,
  maxDocumentBytes,
  minDocumentBytes,
} from "../lib/employee-documents.js";

export type PolicyUploadFile = {
  buffer: Buffer;
  mime: string;
  fileName: string;
};

export type PolicyUpload = {
  fields: Record<string, string>;
  file?: PolicyUploadFile;
};

export type PolicyUploadRequest = Request & {
  policyUpload?: PolicyUpload;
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

/**
 * Parses a policy version submission. Unlike the employee-document parser this
 * tolerates a body-only version (no file) — a policy version can carry either a
 * file OR body text. Non-multipart requests fall through so JSON handlers work.
 */
export const parsePolicyUpload = (req: PolicyUploadRequest, res: Response, next: NextFunction) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    // JSON body-only submissions are handled by the route directly.
    next();
    return;
  }

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: maxDocumentBytes },
  });

  const fields: Record<string, string> = {};
  let file: PolicyUploadFile | undefined;
  let rejected = false;
  let tooLarge = false;
  let tooSmall = false;

  busboy.on("field", (name, value) => {
    fields[name] = String(value).trim();
  });

  busboy.on("file", (fieldName, stream, info) => {
    if (fieldName !== "file") {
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
      if (tooLarge || chunks.length === 0) return;
      const buffer = Buffer.concat(chunks);
      if (buffer.length < minDocumentBytes) {
        tooSmall = true;
        return;
      }
      file = {
        buffer,
        mime,
        fileName: info.filename || "policy",
      };
    });
  });

  busboy.on("error", () => {
    res.status(400).json({ success: false, message: "Could not read policy upload." });
  });

  busboy.on("finish", () => {
    if (tooLarge || tooSmall) {
      res.status(400).json({
        success: false,
        message: `File must be ${documentSizeRangeLabel}.`,
      });
      return;
    }
    if (rejected) {
      res.status(400).json({
        success: false,
        message: "File must be a PDF, DOCX, JPG, or PNG.",
      });
      return;
    }
    req.policyUpload = { fields, file };
    next();
  });

  req.pipe(busboy);
};
