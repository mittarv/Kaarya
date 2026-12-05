import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  employeeCompletionSections,
  summarizeProfileCompletion,
} from "./employee-profile-completion.ts";

describe("employee profile completion", () => {
  it("counts the same required personal profile fields as the backend gate", () => {
    const sections = employeeCompletionSections({
      phone: "9876543210",
      profile: {
        dateOfBirth: "1995-01-05",
        emergencyContactName: "Anita",
        emergencyContactPhone: "9000012345",
      },
    });

    const personal = sections.find((section) => section.label === "Personal Details");

    assert.ok(personal);
    assert.equal(personal.total, 4);
    assert.equal(personal.filled, 4);
    assert.equal(personal.complete, true);
  });

  it("treats masked sensitive values as completed profile data", () => {
    const sections = employeeCompletionSections({
      phone: "**********",
      profile: {
        dateOfBirth: "**********",
        emergencyContactName: "Anita",
        emergencyContactPhone: "**********",
      },
    });

    const personal = sections.find((section) => section.label === "Personal Details");

    assert.ok(personal);
    assert.equal(personal.filled, 4);
    assert.equal(personal.complete, true);
  });

  it("counts the four profile tab sections consistently across employee and admin views", () => {
    const sections = employeeCompletionSections({
      employeeNumber: "23",
      department: { name: "Engineering" },
      designation: { name: "Software Engineer" },
      employmentType: "Intern",
      phone: "9876543210",
      profile: {
        dateOfBirth: "1995-01-05",
        emergencyContactName: "Anita",
        emergencyContactPhone: "9000012345",
        identityDocumentType: "aadhaar",
        identityIssuingCountry: "IN",
        bankAccountHolderName: "Anita",
        bankName: "HDFC",
        bankAccountType: "savings",
        bankAccountNumber: "1234567890",
        taxIdentifier: "ABCDE1234F",
      },
    });

    assert.deepEqual(
      sections.map((section) => [section.label, section.complete]),
      [
        ["Job Details", true],
        ["Personal Details", true],
        ["Identity Details", true],
        ["Bank & Statutory", true],
      ],
    );

    const otherDefaultComplete = employeeCompletionSections({
      profile: {
        identityDocumentType: "other",
        identityIssuingCountry: "IN",
      },
    });
    assert.equal(
      otherDefaultComplete.find((section) => section.label === "Identity Details")?.complete,
      true,
    );

    const otherNamedComplete = employeeCompletionSections({
      profile: {
        identityDocumentType: "OCI Card",
        identityIssuingCountry: "IN",
      },
    });
    assert.equal(
      otherNamedComplete.find((section) => section.label === "Identity Details")?.complete,
      true,
    );

    const bankOnlyMandatory = employeeCompletionSections({
      profile: {
        bankAccountHolderName: "Anita",
        bankAccountNumber: "1234567890",
      },
    });
    const bankSection = bankOnlyMandatory.find((section) => section.label === "Bank & Statutory");
    assert.ok(bankSection);
    assert.equal(bankSection.complete, true);

    const fallbackSections = employeeCompletionSections({
      employeeNumber: "23",
      departmentId: "",
      department: { name: "SOFTWARE" },
      designationId: "",
      roleName: "A1",
      employmentType: "Intern",
      phone: "",
      profile: {
        phone: "+91 7032276031",
        dateOfBirth: "2000-01-01",
        emergencyContactName: "Anita",
        emergencyContactPhone: "+91 9000012345",
      },
    });
    assert.deepEqual(
      fallbackSections.map((section) => [section.label, section.complete]),
      [
        ["Job Details", true],
        ["Personal Details", true],
        ["Identity Details", false],
        ["Bank & Statutory", false],
      ],
    );

    const summary = summarizeProfileCompletion(fallbackSections);
    assert.equal(summary.totalCount, 4);
    assert.equal(summary.completedCount, 2);
    assert.equal(summary.remainingCount, 2);
    assert.equal(summary.percent, 50);
    assert.equal(summary.allCompleted, false);
    assert.equal(summary.badgeLabel, "• 2 left");
  });
});
