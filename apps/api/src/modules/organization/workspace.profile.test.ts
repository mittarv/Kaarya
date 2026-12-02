import { describe, expect, it } from "vitest";
import { changedSelfProfileFields, employeeSelfProfileSchema } from "./workspace.routes.js";
import {
  isEmployeeProfileComplete,
  isEmployeeSelfProfileComplete,
  missingEmployeeProfileFields,
} from "../../lib/profile-completion.js";

describe("employeeSelfProfileSchema personal section", () => {
  it("accepts saving personal details with only mandatory starred fields filled and normalizes empty gender", () => {
    const parsed = employeeSelfProfileSchema.safeParse({
      section: "personal",
      firstName: "Pavan",
      lastName: "Daravath",
      phone: "+91 9123456789",
      dateOfBirth: "2005-01-01",
      gender: "   ",
      addressLine1: null,
      city: null,
      country: null,
      emergencyContactName: "Ravi",
      emergencyContactPhone: "+91 9876543210",
      emergencyContactRelation: null,
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.gender).toBeNull();
    }
    expect(
      missingEmployeeProfileFields({
        phone: "+91 9123456789",
        dateOfBirth: "2005-01-01",
        emergencyContactName: "Ravi",
        emergencyContactPhone: "+91 9876543210",
      }),
    ).toEqual([]);
    expect(
      isEmployeeProfileComplete({
        phone: "+91 9123456789",
        dateOfBirth: "2005-01-01",
        emergencyContactName: "Ravi",
        emergencyContactPhone: "+91 9876543210",
      }),
    ).toBe(true);
  });

  it("still rejects missing mandatory phone, dateOfBirth, or emergency contact fields on personal save", () => {
    const base = {
      section: "personal" as const,
      firstName: "Pavan",
      lastName: "Daravath",
      phone: "+91 9123456789",
      dateOfBirth: "2005-01-01",
      emergencyContactName: "Ravi",
      emergencyContactPhone: "+91 9876543210",
    };

    expect(employeeSelfProfileSchema.safeParse({ ...base, phone: "" }).success).toBe(false);
    expect(employeeSelfProfileSchema.safeParse({ ...base, dateOfBirth: "" }).success).toBe(false);
    expect(employeeSelfProfileSchema.safeParse({ ...base, emergencyContactName: "" }).success).toBe(
      false,
    );
    expect(
      employeeSelfProfileSchema.safeParse({ ...base, emergencyContactPhone: "" }).success,
    ).toBe(false);
  });
});

describe("employee profile approval payload", () => {
  it("includes edited personal names and ignores unchanged fields", () => {
    expect(
      changedSelfProfileFields(
        { firstName: "Riya", lastName: "Shah", phone: "9876543210" },
        { firstName: "Riya", lastName: "Patel", phone: "9876543210" },
      ),
    ).toEqual({ lastName: "Patel" });
  });

  it("keeps bank and statutory edits together without exposing verification state", () => {
    expect(
      changedSelfProfileFields(
        { bankName: "Old Bank", taxIdentifier: null, bankVerificationStatus: "verified" },
        { bankName: "New Bank", taxIdentifier: "ABCDE1234F", bankVerificationStatus: "unverified" },
      ),
    ).toEqual({ bankName: "New Bank", taxIdentifier: "ABCDE1234F" });
  });

  it("preserves a cleared identity expiry date and ignores equivalent date formats", () => {
    expect(
      changedSelfProfileFields(
        { identityExpiresOn: "2026-12-31", dateOfBirth: "1995-02-10" },
        { identityExpiresOn: null, dateOfBirth: new Date("1995-02-10T00:00:00.000Z") },
      ),
    ).toEqual({ identityExpiresOn: null });
  });
});

describe("profile completion after approval", () => {
  const required = {
    phone: "+91 9123456789",
    dateOfBirth: "2000-01-01",
    emergencyContactName: "Ravi",
    emergencyContactPhone: "+91 9876543210",
    taxIdentifier: "ABCDE1234F",
    identityDocumentType: "pan",
    governmentId: "ABCDE1234F",
    identityDocumentCount: 0,
  };

  it("becomes complete once the reviewed personal, bank and identity details are saved", () => {
    expect(isEmployeeSelfProfileComplete(required)).toBe(true);
    expect(isEmployeeSelfProfileComplete({ ...required, taxIdentifier: null })).toBe(false);
    expect(isEmployeeSelfProfileComplete({ ...required, governmentId: null })).toBe(false);
    expect(
      isEmployeeSelfProfileComplete({ ...required, governmentId: null, identityDocumentCount: 1 }),
    ).toBe(true);
  });
});
