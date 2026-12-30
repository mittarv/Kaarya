import Busboy from "busboy";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";

export const ANNOUNCEMENT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export const ANNOUNCEMENT_IMAGE_EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export type AnnouncementUploadFile = {
  buffer: Buffer;
  mime: string;
  fileName: string;
};

export type AnnouncementUpload = {
  fields: Record<string, string>;
  file?: AnnouncementUploadFile;
};

export type AnnouncementUploadRequest = Request & {
  announcementUpload?: AnnouncementUpload;
};

const isAllowedAnnouncementImageMime = (mime: string) =>
  Object.prototype.hasOwnProperty.call(ANNOUNCEMENT_IMAGE_EXT, mime);

const inferMime = (mimeType: string, filename: string) => {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized && isAllowedAnnouncementImageMime(normalized)) {
    return normalized;
  }
  const ext = path.extname(filename).replace(/^\./, "").toLowerCase();
  return EXT_TO_MIME[ext] ?? normalized;
};

/**
 * Parses an announcement create/edit submission. Image attachment is optional:
 * multipart requests without a file work identically to JSON requests, and
 * non-multipart requests fall through untouched.
 */
export const parseAnnouncementUpload = (
  req: AnnouncementUploadRequest,
  res: Response,
  next: NextFunction,
) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    next();
    return;
  }

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: ANNOUNCEMENT_IMAGE_MAX_BYTES },
  });

  const fields: Record<string, string> = {};
  let file: AnnouncementUploadFile | undefined;
  let rejected = false;
  let tooLarge = false;

  busboy.on("field", (name, value) => {
    fields[name] = String(value);
  });

  busboy.on("file", (fieldName, stream, info) => {
    if (fieldName !== "image" && fieldName !== "file") {
      stream.resume();
      return;
    }
    const mime = inferMime(info.mimeType, info.filename);
    if (!isAllowedAnnouncementImageMime(mime)) {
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
      file = {
        buffer: Buffer.concat(chunks),
        mime,
        fileName: info.filename || `announcement.${ANNOUNCEMENT_IMAGE_EXT[mime] ?? "png"}`,
      };
    });
  });

  busboy.on("error", () => {
    res.status(400).json({ success: false, message: "Could not read announcement image upload." });
  });

  busboy.on("finish", () => {
    if (tooLarge) {
      res.status(400).json({
        success: false,
        message: `Image must be no larger than ${Math.floor(ANNOUNCEMENT_IMAGE_MAX_BYTES / (1024 * 1024))} MB.`,
      });
      return;
    }
    if (rejected) {
      res.status(400).json({
        success: false,
        message: "Image must be a JPG, PNG, or WebP file.",
      });
      return;
    }
    req.announcementUpload = { fields, file };
    next();
  });

  req.pipe(busboy);
};
