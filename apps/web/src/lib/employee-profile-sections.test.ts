import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adminEmployeeNavGroups,
  buildSectionPatch,
  customFieldPatch,
  formatMissingRequiredDocumentsError,
  isWorkEmailEditable,
  missingRequiredDocuments,
  pendingApprovalPillsForSection,
  profileNavGroups,
  runDocumentUploadQueue,
  sectionFieldLabels,
  sectionFormKeys,
  validateProfileSection,
  type NamedUploadQueueItem,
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

  it("allows clearing or short optional PAN on bank save while enforcing mandatory bank fields", () => {
    assert.equal(
      validateProfileSection(
        "bank",
        { bankAccountHolderName: "Ada", bankAccountNumber: "123456", taxIdentifier: "" },
        { taxIdentifier: "ABCDE1234F" },
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      null,
    );
    assert.equal(
      validateProfileSection(
        "bank",
        { bankAccountHolderName: "Ada", bankAccountNumber: "123456", taxIdentifier: "   " },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      null,
    );
    assert.equal(
      validateProfileSection(
        "bank",
        { bankAccountHolderName: "Ada", bankAccountNumber: "123456", taxIdentifier: "1234" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      null,
    );
    assert.equal(
      validateProfileSection(
        "bank",
        { bankAccountHolderName: "", bankAccountNumber: "123456", taxIdentifier: "" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      "Account holder name is required.",
    );
    assert.equal(
      validateProfileSection(
        "bank",
        { bankAccountHolderName: "Ada", bankAccountNumber: "", taxIdentifier: "" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      "Account number is required.",
    );
    assert.equal(
      validateProfileSection(
        "bank",
        { bankAccountHolderName: "Ada", bankAccountNumber: "123456", taxIdentifier: "" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      null,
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
    assert.equal(
      validateProfileSection(
        "identity",
        { identityDocumentType: "", governmentId: "123", identityIssuingCountry: "IN" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      "Document type is required.",
    );
    assert.equal(
      validateProfileSection(
        "identity",
        { identityDocumentType: "aadhaar", governmentId: "", identityIssuingCountry: "IN" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      "Document number is required.",
    );
    assert.equal(
      validateProfileSection(
        "identity",
        { identityDocumentType: "aadhaar", governmentId: "123456789", identityIssuingCountry: "" },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      "Issuing country is required.",
    );
    assert.equal(
      validateProfileSection(
        "identity",
        {
          identityDocumentType: "aadhaar",
          governmentId: "123456789",
          identityIssuingCountry: "IN",
        },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      null,
    );
  });

  it("enforces mandatory Aadhaar and PAN related documents on bank save", () => {
    assert.deepEqual(missingRequiredDocuments([], ["Aadhaar", "PAN"]), ["Aadhaar", "PAN"]);
    assert.equal(
      formatMissingRequiredDocumentsError(missingRequiredDocuments([], ["Aadhaar", "PAN"])),
      "Upload Aadhaar and PAN in Related Documents before saving.",
    );

    assert.equal(
      formatMissingRequiredDocumentsError(
        missingRequiredDocuments(
          [{ title: "Aadhaar", documentType: "bank_statutory" }],
          ["Aadhaar", "PAN"],
        ),
      ),
      "Upload PAN in Related Documents before saving.",
    );

    assert.equal(
      formatMissingRequiredDocumentsError(
        missingRequiredDocuments([{ title: "Aadhaar", documentType: "other" }], ["Aadhaar", "PAN"]),
      ),
      "Upload Aadhaar and PAN in Related Documents before saving.",
    );

    assert.equal(
      formatMissingRequiredDocumentsError(
        missingRequiredDocuments(
          [{ title: "Aadhaar", documentType: "bank_statutory" }],
          ["Aadhaar", "PAN"],
          ["PAN"],
        ),
      ),
      null,
    );

    assert.equal(
      formatMissingRequiredDocumentsError(
        missingRequiredDocuments(
          [
            { title: "aadhaar card", documentType: "bank_statutory" },
            { title: "PAN", documentType: "tax_form" },
          ],
          ["Aadhaar", "PAN"],
        ),
      ),
      null,
    );
  });

  it("clears only succeeded items on partial upload failure so retries do not duplicate uploads", async () => {
    let quickFiles: Record<string, string | null> = {
      Aadhaar: "aadhaar.pdf",
      PAN: "pan.pdf",
    };
    let otherName = "Form 16";
    let otherFile: string | null = "form16.pdf";
    const posted: string[] = [];

    const buildQueue = (): Array<NamedUploadQueueItem<string>> => {
      const queue: Array<NamedUploadQueueItem<string>> = [];
      for (const slotTitle of ["Aadhaar", "PAN"]) {
        const file = quickFiles[slotTitle];
        if (file) queue.push({ kind: "quick", slotTitle, title: slotTitle, file });
      }
      if (otherFile) {
        queue.push({ kind: "other", title: otherName, file: otherFile });
      }
      return queue;
    };

    const markUploaded = (item: NamedUploadQueueItem<string>) => {
      if (item.kind === "quick") {
        const next = { ...quickFiles };
        delete next[item.slotTitle];
        quickFiles = next;
      } else {
        otherName = "";
        otherFile = null;
      }
    };

    let shouldFailPan = true;
    const firstAttempt = await runDocumentUploadQueue(
      buildQueue(),
      async (item) => {
        posted.push(item.title);
        if (item.title === "PAN" && shouldFailPan) {
          throw new Error("Upload failed");
        }
      },
      markUploaded,
    );

    assert.equal(firstAttempt.uploadedCount, 1);
    assert.ok(firstAttempt.error instanceof Error);
    assert.deepEqual(quickFiles, { PAN: "pan.pdf" });
    assert.equal(otherFile, "form16.pdf");

    shouldFailPan = false;
    const retryAttempt = await runDocumentUploadQueue(
      buildQueue(),
      async (item) => {
        posted.push(item.title);
      },
      markUploaded,
    );

    assert.equal(retryAttempt.uploadedCount, 2);
    assert.equal(retryAttempt.error, null);
    assert.deepEqual(quickFiles, {});
    assert.equal(otherFile, null);
    assert.equal(otherName, "");
    assert.deepEqual(posted, ["Aadhaar", "PAN", "PAN", "Form 16"]);
  });

  it("shows pending approval pills only for the related section", () => {
    const pendingChanges = [
      { id: "req-1", section: "personal" },
      { id: "req-2", section: "bank" },
      { id: "req-3", section: "statutory" },
    ];

    assert.deepEqual(
      pendingApprovalPillsForSection(pendingChanges, "job").map((badge) => badge.label),
      [],
    );
    assert.deepEqual(
      pendingApprovalPillsForSection(pendingChanges, "personal").map((badge) => badge.label),
      ["Personal update pending"],
    );
    assert.deepEqual(
      pendingApprovalPillsForSection(pendingChanges, "bank").map((badge) => badge.label),
      ["Bank update pending", "Statutory update pending"],
    );
    assert.deepEqual(
      pendingApprovalPillsForSection([{ id: "req-4", section: "identity" }], "identity").map(
        (badge) => badge.label,
      ),
      ["Identity update pending"],
    );
  });
});

describe("custom fields placed in profile tabs", () => {
  const layout = [
    {
      fieldKey: "passport_number",
      label: "Passport number",
      section: "identity" as const,
      fieldType: "text" as const,
      options: [],
      employeeEditable: true,
      requiresApproval: true,
    },
    {
      fieldKey: "badge",
      label: "Badge",
      section: "identity" as const,
      fieldType: "text" as const,
      options: [],
      employeeEditable: false,
      requiresApproval: true,
    },
    {
      fieldKey: "uan_extra",
      label: "Extra",
      section: "statutory" as const,
      fieldType: "text" as const,
      options: [],
      employeeEditable: true,
      requiresApproval: false,
    },
  ];
  const form = {
    "custom:passport_number": " A123 ",
    "custom:badge": "B1",
    "custom:uan_extra": "x",
  };

  it("sends only the tab's fields, and only editable ones for self-service", () => {
    const ctx = { revealed: new Set<string>(), layout };
    assert.deepEqual(customFieldPatch("identity", form, ctx), {
      passport_number: "A123",
      badge: "B1",
    });
    assert.deepEqual(customFieldPatch("identity", form, ctx, true), { passport_number: "A123" });
    assert.deepEqual(customFieldPatch("bank", form, ctx), { uan_extra: "x" });
    assert.equal(customFieldPatch("personal", form, ctx), undefined);
  });

  it("skips masked values that were not revealed", () => {
    const ctx = { revealed: new Set<string>(), layout, maskedFields: ["custom.badge"] };
    assert.deepEqual(customFieldPatch("identity", form, ctx), { passport_number: "A123" });
  });

  it("includes placed keys in the tab's form keys", () => {
    assert.ok(sectionFormKeys("identity", { layout }).includes("custom:badge"));
  });
});
