import { describe, expect, it } from "vitest";
import { allowedDocumentMime } from "../lib/employee-documents.js";
import { DOCUMENT_EXT_MIME, inferDocumentUploadMime } from "./parse-document-upload.js";

describe("parse-document-upload mime inference", () => {
  it("keeps a valid declared MIME", () => {
    expect(inferDocumentUploadMime("application/pdf", "x.bin")).toBe("application/pdf");
  });

  it("falls back to DOCUMENT_EXT_MIME when declared MIME is empty", () => {
    expect(inferDocumentUploadMime("", "offer.docx")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    expect(inferDocumentUploadMime("", "photo.JPEG")).toBe("image/jpeg");
  });

  it("falls back to DOCUMENT_EXT_MIME when declared MIME is not allowed", () => {
    expect(inferDocumentUploadMime("application/octet-stream", "scan.png")).toBe("image/png");
  });

  it("defines DOCUMENT_EXT_MIME for every supported extension", () => {
    expect(Object.keys(DOCUMENT_EXT_MIME).length).toBeGreaterThan(0);
    for (const mime of Object.values(DOCUMENT_EXT_MIME)) {
      expect(allowedDocumentMime(mime)).toBe(true);
    }
  });
});
