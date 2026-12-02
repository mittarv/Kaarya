import { describe, expect, it } from "vitest";
import { changedSelfProfileFields, employeeSelfProfileSchema } from "./workspace.routes.js";
import { isEmployeeSelfProfileComplete } from "../../lib/profile-completion.js";

const requiredDetails = {
  section: "personal" as const,
  firstName: "Pavan",
  lastName: "Daravath",
  phone: "+91 9123456789",
  dateOfBirth: "2005-01-01",
  emergencyContactName: "Ravi",
  emergencyContactPhone: "+91 9876543210",
};

describe("employee personal details save", () => {
  it("accepts the required fields without gender or address", () => {
    expect(
      employeeSelfProfileSchema.safeParse({
        ...requiredDetails,
        gender: "",
        addressLine1: "",
        city: "",
        country: "",
      }).success,
    ).toBe(true);
  });

  it("still rejects a missing required contact", () => {
    expect(
      employeeSelfProfileSchema.safeParse({ ...requiredDetails, emergencyContactPhone: "" })
        .success,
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
    gender: "male",
    addressLine1: "12 Main Road",
    city: "Hyderabad",
    country: "India",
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
