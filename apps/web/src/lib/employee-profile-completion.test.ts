import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { employeeCompletionSections } from "./employee-profile-completion.ts";

describe("employee profile completion", () => {
  it("counts the same required personal profile fields as the backend gate", () => {
    const sections = employeeCompletionSections({
      phone: "9876543210",
      profile: {
        dateOfBirth: "1995-01-05",
        gender: "male",
        addressLine1: "12 Banjara Hills",
        city: "Hyderabad",
        country: "IN",
        emergencyContactName: "Anita",
        emergencyContactPhone: "9000012345",
      },
    });

    const personal = sections.find((section) => section.label === "Personal Details");

    assert.ok(personal);
    assert.equal(personal.total, 8);
    assert.equal(personal.filled, 8);
    assert.equal(personal.complete, true);
  });

  it("treats masked sensitive values as completed profile data", () => {
    const sections = employeeCompletionSections({
      phone: "**********",
      profile: {
        dateOfBirth: "**********",
        gender: "male",
        addressLine1: "***********",
        city: "Hyderabad",
        country: "IN",
        emergencyContactName: "Anita",
        emergencyContactPhone: "**********",
      },
    });

    const personal = sections.find((section) => section.label === "Personal Details");

    assert.ok(personal);
    assert.equal(personal.filled, 8);
    assert.equal(personal.complete, true);
  });

  it("counts uploaded documents as a required completion section", () => {
    const sections = employeeCompletionSections({
      phone: "9876543210",
      profile: {
        dateOfBirth: "1995-01-05",
        gender: "male",
        addressLine1: "12 Banjara Hills",
        city: "Hyderabad",
        country: "IN",
        emergencyContactName: "Anita",
        emergencyContactPhone: "9000012345",
        identityDocumentType: "passport",
        identityIssuingCountry: "IN",
        identityVerificationStatus: "verified",
        bankAccountHolderName: "Anita",
        bankName: "HDFC",
        bankAccountType: "savings",
        bankVerificationStatus: "verified",
        bankAccountNumber: "1234567890",
        governmentId: "AB1234567",
        taxIdentifier: "ABCDE1234F",
      },
      documents: [{ id: "doc-1" }],
    });

    const documents = sections.find((section) => section.label === "Other Documents");

    assert.ok(documents);
    assert.equal(documents.total, 1);
    assert.equal(documents.filled, 1);
    assert.equal(documents.complete, true);
  });
});
