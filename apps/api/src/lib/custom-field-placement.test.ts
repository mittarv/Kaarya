import { describe, expect, it } from "vitest";
import { normalizeCustomValue, placementsForSelfSection } from "./custom-field-placement.js";

const def = (fieldType: string, options: unknown = null) => ({
  fieldType,
  options: options as never,
  label: "Field",
});

describe("normalizeCustomValue", () => {
  it("accepts valid values and blanks", () => {
    expect(normalizeCustomValue(def("number"), " 42 ")).toEqual({ value: "42" });
    expect(normalizeCustomValue(def("date"), "2030-08-12")).toEqual({ value: "2030-08-12" });
    expect(normalizeCustomValue(def("dropdown", ["S", "M"]), "M")).toEqual({ value: "M" });
    expect(normalizeCustomValue(def("yes_no"), "yes")).toEqual({ value: "yes" });
    expect(normalizeCustomValue(def("number"), "  ")).toEqual({ value: "" });
  });

  it("rejects values that do not match the type", () => {
    expect(normalizeCustomValue(def("number"), "abc")).toHaveProperty("error");
    expect(normalizeCustomValue(def("date"), "12-08-2030")).toHaveProperty("error");
    expect(normalizeCustomValue(def("dropdown", ["S"]), "XL")).toHaveProperty("error");
    expect(normalizeCustomValue(def("yes_no"), "maybe")).toHaveProperty("error");
  });
});

describe("placementsForSelfSection", () => {
  it("maps profile tabs to their sub-groups", () => {
    expect(placementsForSelfSection("bank")).toEqual(["bank_account", "statutory"]);
    expect(placementsForSelfSection("job")).toEqual([]);
  });
});
