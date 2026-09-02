import { describe, expect, it } from "vitest";
import { coerceDateOnly, looksMaskedValue, normalizeEmployeeUpdateBody } from "./date-only.js";

describe("date-only helpers", () => {
  it("keeps ISO dates", () => {
    expect(coerceDateOnly("2026-08-31")).toBe("2026-08-31");
  });

  it("converts DD-MM-YYYY dates", () => {
    expect(coerceDateOnly("31-08-2026")).toBe("2026-08-31");
    expect(coerceDateOnly("31/08/2026")).toBe("2026-08-31");
  });

  it("extracts the date from ISO datetimes", () => {
    expect(coerceDateOnly("2026-08-31T00:00:00.000Z")).toBe("2026-08-31");
  });

  it("treats empty values as null", () => {
    expect(coerceDateOnly("")).toBeNull();
    expect(coerceDateOnly("   ")).toBeNull();
    expect(coerceDateOnly(null)).toBeNull();
  });

  it("detects masked values", () => {
    expect(looksMaskedValue("**********")).toBe(true);
    expect(looksMaskedValue("******2688")).toBe(true);
    expect(looksMaskedValue("9876542688")).toBe(false);
  });

  it("omits masked dates and sensitive strings from employee updates", () => {
    expect(
      normalizeEmployeeUpdateBody({
        joinedOn: "31-08-2026",
        dateOfBirth: "**********",
        phone: "******2688",
        firstName: "Ada",
        customFields: { secret: "****", note: "ok" },
      }),
    ).toEqual({
      joinedOn: "2026-08-31",
      firstName: "Ada",
      customFields: { note: "ok" },
    });
  });
});
