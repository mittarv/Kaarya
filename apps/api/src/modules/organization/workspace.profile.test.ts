import { describe, expect, it } from "vitest";
import { changedSelfProfileFields, employeeSelfProfileSchema } from "./workspace.routes.js";
import {
  calculateProfileCompletionPercent,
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

  it("allows saving bank details without social security / PAN fields and still enforces mandatory bank columns", () => {
    const okBank = employeeSelfProfileSchema.safeParse({
      section: "bank",
      bankAccountHolderName: "Sindhu Gone",
      bankAccountNumber: "123654987",
      taxIdentifier: null,
      uan: null,
      pfNumber: null,
      esicNumber: null,
    });
    expect(okBank.success).toBe(true);

    const whitespaceOrShortPan = employeeSelfProfileSchema.safeParse({
      section: "bank",
      bankAccountHolderName: "Sindhu Gone",
      bankAccountNumber: "123654987",
      taxIdentifier: " ",
    });
    expect(whitespaceOrShortPan.success).toBe(true);
    if (whitespaceOrShortPan.success) {
      expect(whitespaceOrShortPan.data.taxIdentifier).toBeNull();
    }

    const missingBankAccount = employeeSelfProfileSchema.safeParse({
      section: "bank",
      bankAccountHolderName: "Sindhu Gone",
      bankAccountNumber: "",
    });
    expect(missingBankAccount.success).toBe(false);
  });

  it("computes dashboard/directory profile completion consistently with the 4 profile sections", () => {
    expect(
      calculateProfileCompletionPercent({
        employeeNumber: "23",
        department: { name: "SOFTWARE" },
        designation: { name: "A1" },
        employmentType: "Intern",
        user: { phone: "+91 7032276031" },
        profile: {
          dateOfBirth: "2000-01-01",
          emergencyContactName: "Ravi",
          emergencyContactPhone: "+91 9876543210",
          identityDocumentType: "aadhaar",
          governmentId: "123456789",
          identityIssuingCountry: "IN",
          bankAccountHolderName: "Sindhu Gone",
          bankAccountNumber: "123654987",
        },
        documentsCount: 0,
      }),
    ).toBe(100);

    expect(
      calculateProfileCompletionPercent({
        employeeNumber: "23",
        departmentId: "",
        department: { name: "SOFTWARE" },
        designationId: "",
        roleName: "Intern",
        employmentType: "employee",
        user: { phone: "" },
        profile: {
          phone: "+91 7032276031",
          dateOfBirth: "2000-01-01",
          emergencyContactName: "Ravi",
          emergencyContactPhone: "+91 9876543210",
          bankAccountHolderName: "Sindhu Gone",
          bankAccountNumber: "123654987",
        },
      }),
    ).toBe(50);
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
    expect(isEmployeeSelfProfileComplete({ ...required, taxIdentifier: null })).toBe(true);
    expect(isEmployeeSelfProfileComplete({ ...required, governmentId: null })).toBe(false);
    expect(
      isEmployeeSelfProfileComplete({ ...required, governmentId: null, identityDocumentCount: 1 }),
    ).toBe(true);
  });
});
