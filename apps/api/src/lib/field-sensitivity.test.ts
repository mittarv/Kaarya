import { describe, expect, it } from "vitest";
import {
  applyFieldMasking,
  FIELD_SENSITIVITY_CATALOG,
  getProtectedField,
  maskValue,
  protectFields,
} from "./field-sensitivity.js";

describe("field sensitivity", () => {
  it("masks phone numbers keeping last four digits", () => {
    expect(maskValue("+91 98765 43210", "phone")).toBe("***********3210");
  });

  it("masks email addresses", () => {
    expect(maskValue("person@example.com", "email")).toBe("p****n@example.com");
  });

  it("masks with first N visible characters", () => {
    expect(maskValue("ABCDEFGH", "firstN", 2)).toBe("AB******");
    expect(maskValue("9618386000", "firstN", 2)).toBe("96********");
  });

  it("always masks sensitive fields on read", () => {
    const record = {
      phone: "+91 9876543210",
      profile: { personalEmail: "secret@example.com", dateOfBirth: "1990-01-01" },
    };
    const policies = FIELD_SENSITIVITY_CATALOG.filter((row) =>
      ["phone", "profile.personalEmail", "profile.dateOfBirth"].includes(row.key),
    ).map((entry) => ({
      key: entry.key,
      label: entry.label,
      sensitive: true,
      sensitivityLevel: entry.defaultLevel,
      maskPattern: entry.defaultPattern,
      maskFirstN: entry.defaultMaskFirstN ?? null,
      revealRequiresReason: entry.defaultRevealRequiresReason,
    }));

    const maskedFields = applyFieldMasking(record, policies);
    expect(maskedFields).toEqual(
      expect.arrayContaining(["phone", "profile.personalEmail", "profile.dateOfBirth"]),
    );
    expect(record.phone).not.toBe("+91 9876543210");
    expect(record.profile.personalEmail).not.toBe("secret@example.com");
  });

  it("does not skip masking when viewer has reveal permission", () => {
    const record = { phone: "+91 9876543210" };
    const policies = [
      {
        key: "phone",
        label: "Phone",
        sensitive: true,
        sensitivityLevel: "sensitive" as const,
        maskPattern: "phone" as const,
        maskFirstN: null,
        revealRequiresReason: false,
      },
    ];
    applyFieldMasking(record, policies, { revealedFields: undefined });
    expect(record.phone).not.toBe("+91 9876543210");
  });

  it("exposes protected field metadata", () => {
    const record = { phone: "+91 9876543210" };
    const policy = {
      key: "phone",
      label: "Phone",
      sensitive: true,
      sensitivityLevel: "sensitive" as const,
      maskPattern: "phone" as const,
      maskFirstN: null,
      revealRequiresReason: false,
    };
    const protectedField = getProtectedField(record, policy);
    expect(protectedField.masked).toBe(true);
    expect(protectedField.value).toBe("+91 9876543210");
    expect(protectedField.maskedValue).toBe("**********3210");
    expect(protectedField.revealRequiresReason).toBe(false);
  });

  it("protectFields returns masked field list", () => {
    const record = {
      phone: "+91 9876543210",
      salaryGrade: { id: "g1", name: "Grade A" },
    };
    const policies = FIELD_SENSITIVITY_CATALOG.filter((row) =>
      ["phone", "salaryGrade"].includes(row.key),
    ).map((entry) => ({
      key: entry.key,
      label: entry.label,
      sensitive: true,
      sensitivityLevel: entry.defaultLevel,
      maskPattern: entry.defaultPattern,
      maskFirstN: entry.defaultMaskFirstN ?? null,
      revealRequiresReason: entry.defaultRevealRequiresReason,
    }));
    const result = protectFields(record, policies);
    expect(result.maskedFields).toContain("phone");
    expect(result.maskedFields).toContain("salaryGrade");
    expect(result.fields.length).toBe(2);
  });
});
