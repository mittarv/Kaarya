import Busboy from "busboy";
import path from "node:path";
import type { NextFunction, Request, Response } from "express";
import { allowedLogoMime } from "../lib/uploads.js";

export type LogoUpload = {
  buffer: Buffer;
  mime: string;
};

export type LogoUploadRequest = Request & {
  logoUpload?: LogoUpload;
};

const EXT_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  svg: "image/svg+xml",
};

const inferMime = (mimeType: string, filename: string) => {
  const normalized = mimeType.trim().toLowerCase();
  if (normalized && allowedLogoMime(normalized)) {
    return normalized;
  }
  const ext = path.extname(filename).replace(/^\./, "").toLowerCase();
  return EXT_MIME[ext] ?? normalized;
};

export const parseLogoUpload = (req: LogoUploadRequest, res: Response, next: NextFunction) => {
  const contentType = req.headers["content-type"] || "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) {
    res.status(400).json({ success: false, message: "Choose a logo image." });
    return;
  }

  const busboy = Busboy({
    headers: req.headers,
    limits: { files: 1, fileSize: Math.ceil(1.5 * 1024 * 1024) },
  });

  let upload: LogoUpload | undefined;
  let rejected = false;
  let tooLarge = false;

  busboy.on("file", (fieldName, stream, info) => {
    if (fieldName !== "logo" && fieldName !== "avatar") {
      stream.resume();
      return;
    }

    const mime = inferMime(info.mimeType, info.filename);
    if (!allowedLogoMime(mime)) {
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
        upload = { buffer: Buffer.concat(chunks), mime };
      }
    });
  });

  busboy.on("error", () => {
    res.status(400).json({ success: false, message: "Could not read logo upload." });
  });

  busboy.on("finish", () => {
    if (tooLarge) {
      res.status(400).json({ success: false, message: "Logo must be under 1.5 MB." });
      return;
    }
    if (rejected) {
      res.status(400).json({
        success: false,
        message: "Logo must be a PNG, JPEG, WebP, or SVG.",
      });
      return;
    }
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a logo image." });
      return;
    }
    req.logoUpload = upload;
    next();
  });

  req.pipe(busboy);
};
