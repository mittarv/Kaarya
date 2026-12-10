export const LOGO_MAX_BYTES = Math.ceil(1.5 * 1024 * 1024);

export const LOGO_MIME_TO_EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

export const allowedLogoMime = (mime: string) =>
  Object.hasOwn(LOGO_MIME_TO_EXT, mime.toLowerCase());

export const logoExtensionForMime = (mime: string) => {
  const ext = LOGO_MIME_TO_EXT[mime.toLowerCase()];
  if (!ext) {
    throw new Error("Logo must be a PNG, JPEG, WebP, or SVG.");
  }
  return ext;
};

export const assertLogoBuffer = (buffer: Buffer, mime: string) => {
  logoExtensionForMime(mime);
  if (buffer.length > LOGO_MAX_BYTES) {
    throw new Error("Logo must be under 1.5 MB.");
  }
};

export const parseInlineLogoDataUrl = (dataUrl: string) => {
  const match = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,(.+)$/i.exec(
    dataUrl.replace(/\s/g, ""),
  );
  if (!match) {
    throw new Error("Logo must be a PNG, JPEG, WebP, or SVG.");
  }
  const mime = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  assertLogoBuffer(buffer, mime);
  return { mime, buffer };
};

export const isInlineLogoUrl = (url: string | null | undefined) =>
  typeof url === "string" && /^data:image\//i.test(url.trim());
