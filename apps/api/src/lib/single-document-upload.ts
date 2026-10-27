import { randomUUID } from "node:crypto";
import path from "node:path";
import Busboy from "busboy";
import type { NextFunction, Request, Response } from "express";
import { allowedDocumentMime, maxDocumentBytes } from "./employee-documents.js";

export type SingleDocumentUpload = {
  buffer: Buffer;
  mime: string;
  fileName: string;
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

/**
 * Express middleware reading one PDF, JPG or PNG (max 10 MB) from a multipart body.
 * `noun` names the file in error messages ("receipt" -> "Choose a receipt file.").
 */
export const singleDocumentUpload =
  <R extends Request>(options: {
    fieldNames: string[];
    noun: string;
    maxBytes?: number;
    attach: (req: R, upload: SingleDocumentUpload) => void;
  }) =>
  (req: R, res: Response, next: NextFunction) => {
    const { fieldNames, noun, attach, maxBytes = maxDocumentBytes } = options;
    const Noun = noun.charAt(0).toUpperCase() + noun.slice(1);
    const contentType = req.headers["content-type"] || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      res.status(400).json({ success: false, message: `Choose a ${noun} file.` });
      return;
    }

    const busboy = Busboy({
      headers: req.headers,
      limits: { files: 1, fileSize: maxBytes },
    });

    let upload: SingleDocumentUpload | undefined;
    let rejected = false;
    let tooLarge = false;

    busboy.on("file", (fieldName, stream, info) => {
      if (!fieldNames.includes(fieldName)) {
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
            fileName: info.filename || noun,
          };
        }
      });
    });

    busboy.on("error", () => {
      res.status(400).json({ success: false, message: `Could not read ${noun} upload.` });
    });

    busboy.on("finish", () => {
      if (tooLarge) {
        res.status(400).json({
          success: false,
          message: `${Noun} must be no larger than ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
        });
        return;
      }
      if (rejected) {
        res.status(400).json({
          success: false,
          message: `${Noun} must be a PDF, JPG, or PNG.`,
        });
        return;
      }
      if (!upload) {
        res.status(400).json({ success: false, message: `Choose a ${noun} file.` });
        return;
      }
      attach(req, upload);
      next();
    });

    req.pipe(busboy);
  };

export const documentStorageKeyFor = (fileName: string) => {
  const ext = path.extname(fileName).replace(/^\./, "").toLowerCase() || "bin";
  return `${randomUUID()}.${ext}`;
};
