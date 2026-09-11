import { describe, expect, it } from "vitest";
import { allowedDocumentMime, normalizeDocumentMeta } from "./employee-documents.js";

describe("employee-documents meta", () => {
  it("accepts known document types and titles", () => {
    expect(normalizeDocumentMeta({ documentType: "resume", title: "CV" })).toEqual({
      ok: true,
      documentType: "resume",
      title: "CV",
    });
  });

  it("rejects unknown document types", () => {
    const result = normalizeDocumentMeta({ documentType: "passport_scan", title: "Scan" });
    expect(result.ok).toBe(false);
  });

  it("rejects short titles", () => {
    const result = normalizeDocumentMeta({ documentType: "other", title: "A" });
    expect(result.ok).toBe(false);
  });

  it("defaults document type to other", () => {
    expect(normalizeDocumentMeta({ title: "Misc file" })).toEqual({
      ok: true,
      documentType: "other",
      title: "Misc file",
    });
  });

  it("allows only configured MIME types", () => {
    expect(allowedDocumentMime("application/pdf")).toBe(true);
    expect(allowedDocumentMime("application/zip")).toBe(false);
    expect(allowedDocumentMime("text/plain")).toBe(false);
  });
});
