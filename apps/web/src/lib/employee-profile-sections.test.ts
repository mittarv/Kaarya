import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adminEmployeeNavGroups,
  buildSectionPatch,
  isWorkEmailEditable,
  profileNavGroups,
  sectionFieldLabels,
  validateProfileSection,
} from "./employee-profile-sections.ts";

const saveContext = {
  pending: false,
  isAdmin: false,
  joiningDateRequired: true,
  maskedFields: ["phone", "profile.bankAccountNumber"],
  revealed: new Set<string>(),
  expectedUpdatedAt: "2026-01-01T00:00:00.000Z",
};

describe("employee profile sections", () => {
  it("lists the Karya fields for each profile section", () => {
    assert.deepEqual(sectionFieldLabels("job", { canAssignLegalEntity: true }).slice(0, 6), [
      "Employee ID",
      "Work email",
      "Job title",
      "Department",
      "Level / Grade",
      "Shift",
    ]);
    assert.ok(sectionFieldLabels("job").includes("Shift"));
    assert.ok(sectionFieldLabels("job").includes("Work type"));
    assert.ok(sectionFieldLabels("job").includes("Secondary work location"));
    assert.ok(sectionFieldLabels("personal").includes("First name"));
    assert.ok(sectionFieldLabels("personal").includes("Preferred name"));
    assert.ok(sectionFieldLabels("personal").includes("Date of birth"));
    assert.ok(sectionFieldLabels("personal").includes("Mobile number"));
    assert.deepEqual(sectionFieldLabels("identity"), [
      "Document type",
      "Document number",
      "Issuing country",
      "Expiry date",
      "Verification status",
    ]);
    assert.ok(sectionFieldLabels("bank").includes("IFSC / bank code"));
    assert.ok(sectionFieldLabels("bank").includes("PAN / tax identifier"));
    assert.ok(sectionFieldLabels("bank").includes("UAN"));
    assert.ok(sectionFieldLabels("bank").includes("ESIC number"));
  });

  it("groups navigation and hides every section but job for an invite", () => {
    const employed = profileNavGroups({ pending: false, hasCustomFields: true });
    assert.deepEqual(
      employed.map((group) => group.label),
      ["Information", "Additional"],
    );
    assert.deepEqual(
      employed[0]?.items.map((item) => item.label),
      ["Job Details", "Personal Details", "Identity Details"],
    );
    assert.deepEqual(
      employed[1]?.items.map((item) => item.id),
      ["bank", "documents", "custom"],
    );
    assert.deepEqual(
      profileNavGroups({ pending: false, hasCustomFields: false })[1]?.items.map((item) => item.id),
      ["bank", "documents"],
    );

    const invite = profileNavGroups({ pending: true, hasCustomFields: true });
    assert.deepEqual(
      invite.flatMap((group) => group.items.map((item) => item.id)),
      ["job"],
    );

    const adminEmployed = adminEmployeeNavGroups(false);
    assert.deepEqual(
      adminEmployed.flatMap((group) => group.items.map((item) => item.id)),
      ["job", "personal", "identity", "bank", "payslips"],
    );
    const adminInvite = adminEmployeeNavGroups(true);
    assert.deepEqual(
      adminInvite.flatMap((group) => group.items.map((item) => item.id)),
      ["job"],
    );
    assert.deepEqual(sectionFieldLabels("job", { pending: true }), [
      "First name",
      "Last name",
      "Employee ID",
      "Work email",
      "Job title",
      "Department",
    ]);
  });

  it("keeps work email out of the employed save and omits masked values", () => {
    assert.equal(isWorkEmailEditable(false), false);
    assert.equal(isWorkEmailEditable(true), true);

    const employed = buildSectionPatch(
      "job",
      {
        firstName: "Abhinav",
        lastName: "Erolla",
        employeeNumber: "220TAE",
        email: "abhinav.erolla@mittarv.com",
        phone: "98******00",
        departmentId: "dept",
        designationId: "title",
        salaryGradeId: "grade",
        shiftTypeId: "shift",
        reportsToMembershipId: "",
        employmentType: "Full-time",
        employmentStatus: "active",
        joinedOn: "2025-10-27",
        workType: "onsite",
        primaryWorkLocation: "Hyderabad",
        secondaryWorkLocation: "",
        dateOfBirth: "1990-01-01",
        taxIdentifier: "ABCDE1234F",
      },
      saveContext,
    );

    assert.equal(employed.email, undefined);
    assert.equal(employed.phone, undefined);
    assert.equal(employed.dateOfBirth, undefined);
    assert.equal(employed.taxIdentifier, undefined);
    assert.equal(employed.shiftTypeId, "shift");
    assert.equal(employed.firstName, undefined);
    assert.equal(employed.workLocation, "Hyderabad");

    const personal = buildSectionPatch(
      "personal",
      { firstName: "Abhinav", lastName: "Erolla", phone: "98******00" },
      saveContext,
    );
    assert.equal(personal.firstName, "Abhinav");
    assert.equal(personal.phone, undefined);

    const bank = buildSectionPatch(
      "bank",
      { bankName: "HDFC", bankAccountNumber: "****4821", bankAccountHolderName: "Abhinav" },
      saveContext,
    );
    assert.equal(bank.bankAccountNumber, undefined);
    assert.equal(bank.bankName, "HDFC");
    assert.equal("firstName" in bank, false);

    const custom = buildSectionPatch(
      "custom",
      { "custom:secret": "****", "custom:note": "ok", firstName: "Abhinav" },
      { ...saveContext, maskedFields: ["custom.secret"] },
    );
    assert.deepEqual(custom.customFields, { note: "ok" });
  });

  it("rejects a cleared PAN and a missing joining date", () => {
    assert.equal(
      validateProfileSection(
        "bank",
        { taxIdentifier: "" },
        { taxIdentifier: "ABCDE1234F" },
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      "PAN cannot be removed once it is saved.",
    );
    assert.equal(
      validateProfileSection(
        "bank",
        { taxIdentifier: "" },
        { taxIdentifier: "AB*****4F" },
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      "PAN cannot be removed once it is saved.",
    );
    assert.equal(
      validateProfileSection(
        "job",
        { firstName: "Ada", employeeNumber: "1", joinedOn: "" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: true },
      ),
      "Joining date is required.",
    );
  });
});
