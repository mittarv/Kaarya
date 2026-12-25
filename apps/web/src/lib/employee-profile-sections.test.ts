import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adminEmployeeNavGroups,
  approvedDocumentIdsForSection,
  buildSectionPatch,
  customFieldPatch,
  documentRowHighlightStatus,
  documentSectionStatusBadges,
  fieldChangeHighlightStatus,
  filterVisibleProfileBadges,
  formatMissingRequiredDocumentsError,
  identityUploadHighlightStatus,
  isSectionEditable,
  isWorkEmailEditable,
  mergePendingDocumentBadges,
  missingRequiredDocuments,
  pendingApprovalPillsForSection,
  pendingOnlyProfileStatuses,
  profileChangeStatusClass,
  profileChangeStatusPillsForSection,
  profileNavGroups,
  quickSlotHighlightStatus,
  runDocumentUploadQueue,
  sectionFieldLabels,
  sectionFormKeys,
  isInactiveChoice,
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
    assert.deepEqual(sectionFieldLabels("job", { canAssignLegalEntity: true }).slice(0, 7), [
      "Employee ID",
      "Work email",
      "Job title",
      "Department",
      "Business unit",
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
    const adminExited = adminEmployeeNavGroups(false, true);
    assert.deepEqual(
      adminExited.map((group) => [group.label, group.items.map((item) => item.id)]),
      [
        ["Information", ["job", "personal", "identity"]],
        ["Additional", ["bank", "documents", "payslips"]],
        ["History", ["attendance", "leave", "exit"]],
      ],
    );
    assert.deepEqual(
      adminEmployeeNavGroups(false, false, true)
        .at(-1)
        ?.items.map((item) => item.id),
      ["attendance", "leave", "claims"],
    );
    assert.equal(isSectionEditable("attendance"), false);
    assert.equal(isSectionEditable("exit"), false);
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
        {
          firstName: "Ada",
          employeeNumber: "1",
          designationId: "t1",
          departmentId: "d1",
          joinedOn: "",
        },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: true },
      ),
      "Joining date is required.",
    );
    assert.equal(
      validateProfileSection(
        "job",
        {
          firstName: "Ada",
          employeeNumber: "1",
          designationId: "t1",
          departmentId: "d1",
          joinedOn: "2026-01-01",
          workType: "",
        },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: true },
      ),
      "Work type is required.",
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
      null,
    );
    assert.equal(
      validateProfileSection(
        "identity",
        {
          identityDocumentType: "other",
          identityDocumentOtherType: "",
          governmentId: "",
          identityIssuingCountry: "IN",
        },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      null,
    );
    assert.equal(
      validateProfileSection(
        "identity",
        {
          identityDocumentType: "other",
          identityDocumentOtherType: "OCI Card",
          governmentId: "",
          identityIssuingCountry: "IN",
        },
        {},
        { pending: false, isAdmin: false, joiningDateRequired: false },
      ),
      null,
    );

    const blankOtherPatch = buildSectionPatch(
      "identity",
      {
        identityDocumentType: "other",
        identityDocumentOtherType: "",
        governmentId: "",
        identityIssuingCountry: "IN",
      },
      { pending: false, isAdmin: false, joiningDateRequired: false, revealed: new Set() },
    );
    assert.equal(blankOtherPatch.identityDocumentType, "other");

    const otherPatch = buildSectionPatch(
      "identity",
      {
        identityDocumentType: "other",
        identityDocumentOtherType: "OCI Card",
        governmentId: "",
        identityIssuingCountry: "IN",
      },
      { pending: false, isAdmin: false, joiningDateRequired: false, revealed: new Set() },
    );
    assert.equal(otherPatch.identityDocumentType, "OCI Card");
    assert.equal(otherPatch.identityDocumentOtherType, undefined);
    assert.equal(otherPatch.governmentId, null);

    const clearedOtherPatch = buildSectionPatch(
      "identity",
      {
        identityDocumentType: "aadhaar",
        identityDocumentOtherType: "OCI Card",
        identityIssuingCountry: "IN",
      },
      { pending: false, isAdmin: false, joiningDateRequired: false, revealed: new Set() },
    );
    assert.equal(clearedOtherPatch.identityDocumentType, "aadhaar");
    assert.equal(clearedOtherPatch.identityDocumentOtherType, undefined);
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
    let otherName = "Form 130";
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
    assert.deepEqual(posted, ["Aadhaar", "PAN", "PAN", "Form 130"]);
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
      ["Awaiting Admin Approval"],
    );
    assert.deepEqual(
      pendingApprovalPillsForSection(pendingChanges, "bank").map((badge) => badge.label),
      ["Awaiting Admin Approval", "Awaiting Admin Approval"],
    );
    assert.deepEqual(
      pendingApprovalPillsForSection([{ id: "req-4", section: "identity" }], "identity").map(
        (badge) => badge.label,
      ),
      ["Awaiting Admin Approval"],
    );
  });

  it("maps section approval badges and modified-only field highlights for pending, approved, and rejected states", () => {
    const statuses = [
      {
        id: "req-job",
        section: "job",
        tabSection: "job" as const,
        status: "pending" as const,
        modifiedFields: ["workLocation", "secondaryWorkLocation"],
        acknowledged: false,
        decisionReason: null,
        createdAt: "2026-06-01T10:00:00.000Z",
        decidedAt: null,
      },
      {
        id: "req-personal",
        section: "personal",
        tabSection: "personal" as const,
        status: "approved" as const,
        modifiedFields: ["phone"],
        acknowledged: false,
        decisionReason: null,
        createdAt: "2026-06-01T10:00:00.000Z",
        decidedAt: "2026-06-01T11:00:00.000Z",
      },
      {
        id: "req-identity",
        section: "identity",
        tabSection: "identity" as const,
        status: "rejected" as const,
        modifiedFields: ["identityDocumentType", "governmentId"],
        acknowledged: false,
        decisionReason: "Mismatch with upload",
        createdAt: "2026-06-01T10:00:00.000Z",
        decidedAt: "2026-06-01T12:00:00.000Z",
      },
      {
        id: "req-bank",
        section: "bank",
        tabSection: "bank" as const,
        status: "rejected" as const,
        modifiedFields: ["bankName"],
        acknowledged: true,
        decisionReason: "Invalid bank name",
        createdAt: "2026-06-01T10:00:00.000Z",
        decidedAt: "2026-06-01T13:00:00.000Z",
      },
    ];

    assert.deepEqual(profileChangeStatusPillsForSection(statuses, "job"), [
      {
        id: "req-job",
        key: "job:pending:req-job",
        section: "job",
        status: "pending",
        tone: "progress",
        label: "Awaiting Admin Approval",
        description: "These updated fields are awaiting admin approval.",
        decisionReason: null,
      },
    ]);
    assert.deepEqual(profileChangeStatusPillsForSection(statuses, "personal"), [
      {
        id: "req-personal",
        key: "personal:approved:req-personal",
        section: "personal",
        status: "approved",
        tone: "active",
        label: "Changes Approved",
        description: "Your submitted profile changes have been approved.",
        decisionReason: null,
      },
    ]);
    assert.deepEqual(
      profileChangeStatusPillsForSection(
        statuses.map((item) =>
          item.id === "req-personal" ? { ...item, acknowledged: true } : item,
        ),
        "personal",
      ),
      [],
    );
    assert.equal(
      profileChangeStatusPillsForSection(statuses, "identity")[0]?.label,
      "Changes Rejected",
    );
    assert.deepEqual(profileChangeStatusPillsForSection(statuses, "bank"), []);

    assert.equal(fieldChangeHighlightStatus(statuses, "job", "primaryWorkLocation"), "pending");
    assert.equal(fieldChangeHighlightStatus(statuses, "job", "departmentId"), null);
    const customStatuses = [
      { ...statuses[0], tabSection: "identity", modifiedFields: ["custom.passport_number"] },
    ];
    assert.equal(
      fieldChangeHighlightStatus(customStatuses, "identity", "custom:passport_number"),
      statuses[0].status,
    );
    assert.equal(fieldChangeHighlightStatus(customStatuses, "identity", "custom:visa"), null);
    assert.equal(fieldChangeHighlightStatus(statuses, "personal", "phone"), "approved");
    assert.equal(
      fieldChangeHighlightStatus(
        statuses.map((item) =>
          item.id === "req-personal" ? { ...item, acknowledged: true } : item,
        ),
        "personal",
        "phone",
      ),
      null,
    );
    assert.equal(
      fieldChangeHighlightStatus(statuses, "identity", "identityDocumentOtherType", {
        identityDocumentType: "other",
      }),
      "rejected",
    );
    assert.equal(fieldChangeHighlightStatus(statuses, "identity", "identityIssuingCountry"), null);
    assert.equal(fieldChangeHighlightStatus(statuses, "bank", "bankName"), null);
  });

  it("enforces mandatory phone validation on employee personal edits", () => {
    const base = {
      firstName: "Aarav",
      lastName: "Sharma",
      country: "IN",
      phone: "",
    };
    const ctx = { pending: false, isAdmin: true, joiningDateRequired: false };

    assert.equal(
      validateProfileSection("personal", { ...base, phone: "" }, {}, ctx),
      "Enter a mobile number.",
    );
    assert.equal(
      validateProfileSection("personal", { ...base, phone: "+91" }, {}, ctx),
      "Enter the full mobile number after the dial code.",
    );
    assert.equal(
      validateProfileSection("personal", { ...base, phone: "+91 123" }, {}, ctx),
      "Enter a valid mobile number (8–15 digits including country code).",
    );
    assert.equal(
      validateProfileSection("personal", { ...base, phone: "+91 9876543210" }, {}, ctx),
      null,
    );
    assert.equal(
      validateProfileSection("personal", { ...base, phone: "9876543210" }, {}, ctx),
      null,
    );
    assert.equal(
      validateProfileSection(
        "personal",
        { ...base, phone: "98******10" },
        {},
        { ...ctx, maskedFields: ["phone"] },
      ),
      null,
    );
    assert.equal(
      validateProfileSection(
        "personal",
        { ...base, phone: "+91 9876543210", emergencyContactPhone: "+91" },
        { emergencyContactPhone: "+91 9876500000" },
        ctx,
      ),
      "Emergency contact mobile: Enter the full mobile number after the dial code.",
    );
  });

  it("highlights uploaded document rows until approved while keeping upload boxes unhighlighted", () => {
    const bankDocs = [
      { title: "Aadhaar", documentType: "bank_statutory", verificationStatus: "pending" },
      { title: "PAN", documentType: "bank_statutory", verificationStatus: "rejected" },
      { title: "Cancelled Cheque", documentType: "bank_statutory", verificationStatus: "verified" },
    ];

    assert.equal(documentRowHighlightStatus(bankDocs[0]!), "pending");
    assert.equal(documentRowHighlightStatus(bankDocs[1]!), "rejected");
    assert.equal(documentRowHighlightStatus(bankDocs[2]!), null);

    assert.equal(
      quickSlotHighlightStatus({ slotTitle: "Aadhaar", documents: bankDocs, editing: false }),
      null,
    );
    assert.equal(
      quickSlotHighlightStatus({ slotTitle: "PAN", documents: bankDocs, editing: false }),
      null,
    );
    assert.equal(
      quickSlotHighlightStatus({
        slotTitle: "PAN",
        documents: bankDocs,
        stagedFile: { name: "pan-new.pdf" },
        editing: true,
      }),
      null,
    );

    assert.equal(profileChangeStatusClass("pending"), "is-change-pending");
    assert.equal(profileChangeStatusClass("approved"), "is-change-approved");
    assert.equal(profileChangeStatusClass("rejected"), "is-change-rejected");
    assert.equal(profileChangeStatusClass("staged"), "is-change-staged");
    assert.equal(profileChangeStatusClass(null), "");
    assert.deepEqual(
      missingRequiredDocuments(
        [
          { title: "Aadhaar", documentType: "bank_statutory", verificationStatus: "verified" },
          { title: "PAN", documentType: "bank_statutory", verificationStatus: "rejected" },
        ],
        ["Aadhaar", "PAN"],
      ),
      ["PAN"],
    );
    const approvedIds = approvedDocumentIdsForSection(
      [
        {
          id: "docdec:10",
          section: "bank",
          tabSection: "bank",
          status: "approved",
          modifiedFields: ["doc-9"],
          acknowledged: false,
          decisionReason: null,
          createdAt: "2026-06-01T10:00:00.000Z",
          decidedAt: "2026-06-01T10:00:00.000Z",
        },
      ],
      "bank",
    );
    assert.equal(
      documentRowHighlightStatus({ id: "doc-9", verificationStatus: "verified" }, { approvedIds }),
      "approved",
    );
    const combinedBankBadges = mergePendingDocumentBadges(
      [
        {
          id: "req-stat-rejected",
          section: "statutory",
          tabSection: "bank",
          status: "rejected",
          modifiedFields: ["taxIdentifier"],
          acknowledged: false,
          decisionReason: "Mismatch",
          createdAt: "2026-06-01T09:00:00.000Z",
          decidedAt: "2026-06-01T09:30:00.000Z",
        },
      ],
      "bank",
      { documents: bankDocs },
    );
    assert.deepEqual(
      combinedBankBadges.map((b) => b.label),
      ["Awaiting Admin Approval", "Changes Rejected"],
    );

    assert.equal(
      identityUploadHighlightStatus({
        rows: [{ verificationStatus: "pending" }],
        editing: true,
      }),
      null,
    );
    assert.equal(
      identityUploadHighlightStatus({
        rows: [{ verificationStatus: "rejected" }],
        stagedFile: { name: "id.png" },
        editing: true,
      }),
      null,
    );

    const bankBadges = mergePendingDocumentBadges(undefined, "bank", { documents: bankDocs });
    assert.equal(bankBadges.length, 1);
    assert.equal(bankBadges[0]?.label, "Awaiting Admin Approval");

    const identityBadges = mergePendingDocumentBadges(undefined, "identity", {
      identityDocuments: [{ verificationStatus: "pending" }],
    });
    assert.equal(identityBadges.length, 1);
    assert.equal(identityBadges[0]?.label, "Awaiting Admin Approval");

    assert.equal(documentRowHighlightStatus(bankDocs[0]!, { includeRejected: false }), "pending");
    assert.equal(documentRowHighlightStatus(bankDocs[1]!, { includeRejected: false }), null);

    const adminFilteredStatuses = pendingOnlyProfileStatuses([
      { id: "r1", section: "personal", status: "pending", fields: ["phone"], decisionReason: null },
      {
        id: "r2",
        section: "identity",
        status: "approved",
        fields: ["profile.governmentId"],
        decisionReason: null,
      },
      {
        id: "r3",
        section: "bank",
        status: "rejected",
        fields: ["profile.bankName"],
        decisionReason: "Mismatch",
      },
    ]);
    assert.deepEqual(
      adminFilteredStatuses.map((item) => item.id),
      ["r1"],
    );

    const mixedTabStatuses = [
      {
        id: "req-bank-pending",
        section: "bank",
        tabSection: "bank" as const,
        status: "pending" as const,
        modifiedFields: ["bankName"],
        acknowledged: false,
        decisionReason: null,
        createdAt: "2026-06-02T11:00:00.000Z",
        decidedAt: null,
      },
      {
        id: "docdec:99",
        section: "bank",
        tabSection: "bank" as const,
        status: "rejected" as const,
        modifiedFields: [],
        acknowledged: false,
        decisionReason: "Blurry scan",
        createdAt: "2026-06-02T12:00:00.000Z",
        decidedAt: "2026-06-02T12:00:00.000Z",
      },
    ];
    assert.deepEqual(
      profileChangeStatusPillsForSection(mixedTabStatuses, "bank").map((b) => b.label),
      ["Awaiting Admin Approval", "Changes Rejected"],
    );
    assert.equal(fieldChangeHighlightStatus(mixedTabStatuses, "bank", "bankName"), "pending");

    const mixedApprovedPlusRejected = [
      {
        id: "req-bank-approved",
        section: "bank",
        tabSection: "bank" as const,
        status: "approved" as const,
        modifiedFields: ["bankName"],
        acknowledged: false,
        decisionReason: null,
        createdAt: "2026-06-02T11:00:00.000Z",
        decidedAt: "2026-06-02T12:05:00.000Z",
      },
      mixedTabStatuses[1]!,
    ];
    const badges = profileChangeStatusPillsForSection(mixedApprovedPlusRejected, "bank");
    assert.deepEqual(
      badges.map((b) => b.label),
      ["Changes Approved", "Changes Rejected"],
    );
    assert.deepEqual(
      filterVisibleProfileBadges(badges, true).map((b) => b.label),
      [],
    );
    assert.deepEqual(
      filterVisibleProfileBadges(badges, false).map((b) => b.label),
      ["Changes Approved", "Changes Rejected"],
    );
  });

  it("shows Related Documents pending pill only when a document itself is pending, not for field-only bank edits", () => {
    const bankFieldPendingOnly = [
      {
        id: "req-bank-pending",
        section: "bank",
        tabSection: "bank" as const,
        status: "pending" as const,
        modifiedFields: ["bankAccountNumber"],
        acknowledged: false,
        decisionReason: null,
        createdAt: "2026-06-03T10:00:00.000Z",
        decidedAt: null,
      },
    ];
    assert.deepEqual(
      documentSectionStatusBadges(bankFieldPendingOnly, "bank", {
        documents: [{ documentType: "bank_statutory", verificationStatus: "verified" }],
      }),
      [],
    );

    const withPendingDocument = documentSectionStatusBadges(bankFieldPendingOnly, "bank", {
      documents: [{ documentType: "bank_statutory", verificationStatus: "pending" }],
    });
    assert.deepEqual(
      withPendingDocument.map((b) => b.label),
      ["Awaiting Admin Approval"],
    );
  });

  it("requires job title (except org admin) and department for every employee", () => {
    const ctx = { pending: false, isAdmin: false, joiningDateRequired: false };
    const job = { employeeNumber: "1", designationId: "t1", departmentId: "d1", workType: "wfo" };
    assert.equal(validateProfileSection("job", job, {}, ctx), null);
    assert.equal(
      validateProfileSection("job", { ...job, designationId: "" }, {}, ctx),
      "Job title is required.",
    );
    assert.equal(
      validateProfileSection("job", { ...job, designationId: "" }, {}, { ...ctx, isAdmin: true }),
      null,
    );
    assert.equal(
      validateProfileSection("job", { ...job, departmentId: "" }, {}, ctx),
      "Department is required.",
    );
  });

  it("flags a saved title or department that is no longer active", () => {
    const active = [{ id: "a" }];
    assert.equal(isInactiveChoice("gone", active), true);
    assert.equal(isInactiveChoice("a", active), false);
    assert.equal(isInactiveChoice("", active), false);
    assert.equal(isInactiveChoice("gone", undefined), false);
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
