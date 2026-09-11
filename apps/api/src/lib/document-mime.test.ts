import { describe, expect, it } from "vitest";
import { detectDocumentMime, verifyDocumentMime } from "./document-mime.js";

/** Minimal ZIP local-file header + entry name (latin1), enough for looksLikeDocxZip. */
const zipWithEntry = (entryName: string, payload = "x") => {
  const name = Buffer.from(entryName, "utf8");
  const data = Buffer.from(payload, "utf8");
  const header = Buffer.alloc(30);
  header[0] = 0x50;
  header[1] = 0x4b;
  header[2] = 0x03;
  header[3] = 0x04;
  header.writeUInt16LE(name.length, 26);
  header.writeUInt16LE(0, 28);
  header.writeUInt32LE(data.length, 18);
  header.writeUInt32LE(data.length, 22);
  return Buffer.concat([header, name, data]);
};

const fakeDocx = () =>
  Buffer.concat([
    zipWithEntry("[Content_Types].xml", "<Types/>"),
    zipWithEntry("word/document.xml", "<w:document/>"),
  ]);

describe("document-mime", () => {
  it("detects PDF magic", () => {
    const buf = Buffer.from("%PDF-1.7\n...");
    expect(detectDocumentMime(buf)).toBe("application/pdf");
  });

  it("detects PNG magic", () => {
    const buf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    expect(detectDocumentMime(buf)).toBe("image/png");
  });

  it("detects JPEG magic", () => {
    const buf = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00]);
    expect(detectDocumentMime(buf)).toBe("image/jpeg");
  });

  it("detects DOCX via ZIP + OOXML entry names", () => {
    expect(detectDocumentMime(fakeDocx())).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
  });

  it("rejects bare ZIP that is not a DOCX package", () => {
    const bareZip = zipWithEntry("readme.txt", "hello");
    expect(detectDocumentMime(bareZip)).toBeNull();
    expect(verifyDocumentMime(bareZip, "application/zip").ok).toBe(false);
  });

  it("rejects mismatched declared MIME", () => {
    const buf = Buffer.from("%PDF-1.4");
    const result = verifyDocumentMime(buf, "image/png");
    expect(result.ok).toBe(false);
  });

  it("accepts matching declared MIME", () => {
    const buf = Buffer.from("%PDF-1.4");
    const result = verifyDocumentMime(buf, "application/pdf");
    expect(result).toEqual({ ok: true, mime: "application/pdf" });
  });

  it("accepts application/zip declared for a real DOCX", () => {
    const result = verifyDocumentMime(fakeDocx(), "application/zip");
    expect(result).toEqual({
      ok: true,
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  });
});
