import { describe, expect, it } from "vitest";
import { pdfSafeText } from "./payslip-pdf.js";

describe("pdfSafeText", () => {
  it("keeps ASCII and Latin-1 characters", () => {
    expect(pdfSafeText("Ñoño Müller, 12 Rue Café")).toBe("Ñoño Müller, 12 Rue Café");
  });

  it("falls back to the base letter for accents outside Latin-1", () => {
    expect(pdfSafeText("Bhāskar Ōta Łukasz")).toBe("Bhaskar Ota ?ukasz");
  });

  it("replaces scripts the built-in fonts cannot draw", () => {
    expect(pdfSafeText("राम 李")).toBe("??? ?");
  });

  it("treats missing values as empty", () => {
    expect(pdfSafeText(null)).toBe("");
    expect(pdfSafeText(undefined)).toBe("");
  });
});
