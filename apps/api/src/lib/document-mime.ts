/** Infer MIME from content signatures (magic bytes). */

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const isZipLocalHeader = (buf: Buffer) =>
  buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;

/** OOXML DOCX packages always include these entry names in the ZIP. */
const looksLikeDocxZip = (buf: Buffer) => {
  if (!isZipLocalHeader(buf)) {
    return false;
  }
  // Scan central/local names without a full ZIP parser — enough to reject bare ZIPs.
  const latin1 = buf.toString("latin1");
  return latin1.includes("[Content_Types].xml") && latin1.includes("word/");
};

const signatures: Array<{ mime: string; test: (buf: Buffer) => boolean }> = [
  {
    mime: "application/pdf",
    test: (buf) => buf.length >= 5 && buf.subarray(0, 5).toString("ascii") === "%PDF-",
  },
  {
    mime: "image/png",
    test: (buf) =>
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a,
  },
  {
    mime: "image/jpeg",
    test: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff,
  },
  {
    mime: DOCX_MIME,
    test: looksLikeDocxZip,
  },
];

export const detectDocumentMime = (buffer: Buffer): string | null => {
  for (const row of signatures) {
    if (row.test(buffer)) {
      return row.mime;
    }
  }
  return null;
};

/**
 * Returns verified MIME when declared MIME matches content, or when declared is empty
 * but content matches an allowed type. Rejects mismatches.
 */
export const verifyDocumentMime = (
  buffer: Buffer,
  declaredMime: string,
): { ok: true; mime: string } | { ok: false; message: string } => {
  const detected = detectDocumentMime(buffer);
  if (!detected) {
    return {
      ok: false,
      message: "File content is not a supported PDF, DOCX, JPG, or PNG.",
    };
  }
  const declared = declaredMime.trim().toLowerCase();
  if (!declared) {
    return { ok: true, mime: detected };
  }
  if (declared === detected) {
    return { ok: true, mime: detected };
  }
  // Allow client sending application/zip for docx when content is a DOCX ZIP (common).
  if (detected === DOCX_MIME && (declared === "application/zip" || declared === DOCX_MIME)) {
    return { ok: true, mime: DOCX_MIME };
  }
  return {
    ok: false,
    message: "File content does not match the declared document type.",
  };
};
