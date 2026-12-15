import { describe, expect, it } from "vitest";
import { changedSelfProfileFields, employeeSelfProfileSchema } from "./workspace.routes.js";
import {
  applyPendingCustomFieldOverlay,
  applyPendingProfileOverlay,
  loadProfileSectionStatuses,
  mergeProfileDocumentDecisionStatuses,
  sectionsForProfileTab,
  serializeMember,
  summarizeProfileChangeStatuses,
} from "../employees/serialize-member.js";
import { hasValidPhoneDigits } from "../../lib/phone.js";
import {
  calculateProfileCompletionPercent,
  isEmployeeProfileComplete,
  isEmployeeSelfProfileComplete,
  missingEmployeeProfileFieldLabels,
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
    expect(isEmployeeSelfProfileComplete({ ...required, governmentId: null })).toBe(true);
    expect(
      isEmployeeSelfProfileComplete({
        ...required,
        identityDocumentType: "other",
        governmentId: null,
        identityDocumentCount: 0,
      }),
    ).toBe(true);
    expect(
      isEmployeeSelfProfileComplete({
        ...required,
        identityDocumentType: "OCI Card",
        governmentId: null,
        identityDocumentCount: 0,
      }),
    ).toBe(true);
    expect(
      isEmployeeSelfProfileComplete({ ...required, governmentId: null, identityDocumentCount: 1 }),
    ).toBe(true);
  });

  it("allows Other document type with or without a custom Document name on identity updates", () => {
    expect(
      employeeSelfProfileSchema.safeParse({
        section: "identity",
        identityDocumentType: "other",
        identityIssuingCountry: "IN",
      }).success,
    ).toBe(true);
    expect(
      employeeSelfProfileSchema.safeParse({
        section: "identity",
        identityDocumentType: "OCI Card",
        identityIssuingCountry: "IN",
      }).success,
    ).toBe(true);
  });

  it("overlays pending profile changes during approval without mutating committed fields", () => {
    const committedUser = {
      id: "user-1",
      email: "pavan@example.com",
      firstName: "Pavan",
      lastName: "Old",
      phone: "+91 9000000000",
      avatarUrl: null,
    };
    const committedProfile = {
      dateOfBirth: new Date("1998-01-01T00:00:00.000Z"),
      gender: "male",
      nationality: null,
      maritalStatus: null,
      personalEmail: null,
      bloodGroup: null,
      preferredName: null,
      alternatePhone: null,
      emergencyContactName: "Ravi",
      emergencyContactPhone: "+91 9888888888",
      emergencyContactRelation: null,
      emergencyContactAddress: null,
      addressLine1: null,
      addressLine2: null,
      city: null,
      state: null,
      postalCode: null,
      country: null,
      permanentAddressLine1: null,
      permanentAddressLine2: null,
      permanentCity: null,
      permanentState: null,
      permanentPostalCode: null,
      permanentCountry: null,
      identityDocumentType: "aadhaar",
      identityIssuingCountry: "IN",
      identityExpiresOn: null,
      identityVerificationStatus: "verified",
      bankAccountHolderName: "Pavan",
      bankName: "Old Bank",
      bankCode: null,
      bankBranch: null,
      bankAccountType: null,
      bankVerificationStatus: "verified",
      bankAccountNumber: "111122223333",
      governmentId: "123412341234",
      taxIdentifier: null,
      uan: null,
      pfNumber: null,
      esicNumber: null,
    };

    const pendingRequests = [
      { section: "personal", payload: { lastName: "NewLast", bloodGroup: "O+" } },
      {
        section: "identity",
        payload: { identityDocumentType: "OCI Card" },
      },
      { section: "bank", payload: { bankName: "New Bank", taxIdentifier: "ABCDE1234F" } },
    ];

    const overlaid = applyPendingProfileOverlay(
      { user: committedUser, profile: committedProfile },
      pendingRequests,
    );
    const serialized = serializeMember(
      {
        id: "mem-1",
        roleSlug: "employee",
        employeeNumber: "EMP-1",
        departmentId: null,
        designationId: null,
        salaryGradeId: null,
        employmentType: "Full-Time",
        employmentStatus: "active",
        joinedOn: null,
        workLocation: null,
        profileComplete: false,
        user: overlaid.user,
        department: { id: "dep-1", name: "Engineering" },
        designation: { id: "des-1", name: "Engineer" },
        salaryGrade: null,
        profile: overlaid.profile,
        moduleAccess: [],
      },
      [],
    );

    expect(serialized.lastName).toBe("NewLast");
    expect(serialized.profile.bloodGroup).toBe("O+");
    expect(serialized.profile.identityDocumentType).toBe("OCI Card");
    expect(serialized.profile.identityVerificationStatus).toBe("pending");
    expect(serialized.profile.bankName).toBe("New Bank");
    expect(serialized.profile.bankVerificationStatus).toBe("pending");
    expect(serialized.profile.taxIdentifier).toBe("ABCDE1234F");

    // Committed rows remain unchanged so rejecting restores previous values immediately.
    expect(committedUser.lastName).toBe("Old");
    expect(committedProfile.bankName).toBe("Old Bank");
    expect(committedProfile.identityDocumentType).toBe("aadhaar");

    const restored = applyPendingProfileOverlay(
      { user: committedUser, profile: committedProfile },
      [],
    );
    expect(restored.user.lastName).toBe("Old");
    expect(restored.profile.bankName).toBe("Old Bank");
    expect(restored.profile.bankVerificationStatus).toBe("verified");
    expect(restored.profile.identityDocumentType).toBe("aadhaar");
    expect(restored.profile.identityVerificationStatus).toBe("verified");
  });

  it("summarizes pending, approved, and unacknowledged/acknowledged rejected statuses per tab section", () => {
    const t1 = new Date("2026-06-01T09:00:00.000Z");
    const t2 = new Date("2026-06-01T10:00:00.000Z");
    const t3 = new Date("2026-06-01T11:00:00.000Z");
    const statuses = summarizeProfileChangeStatuses(
      [
        {
          id: "req-personal-old",
          section: "personal",
          payload: { city: "Old" },
          status: "rejected",
          decisionReason: "Outdated",
          createdAt: t1,
          decidedAt: t1,
        },
        {
          id: "req-personal-new",
          section: "personal",
          payload: { city: "Pune" },
          status: "pending",
          decisionReason: null,
          createdAt: t2,
          decidedAt: null,
        },
        {
          id: "req-job",
          section: "job",
          payload: { primaryWorkLocation: "BLR" },
          status: "approved",
          decisionReason: null,
          createdAt: t1,
          decidedAt: t2,
        },
        {
          id: "req-identity",
          section: "identity",
          payload: { governmentId: "XYZ999" },
          status: "rejected",
          decisionReason: "Blurred copy",
          createdAt: t1,
          decidedAt: t2,
        },
        {
          id: "req-bank",
          section: "bank",
          payload: { bankName: "HDFC" },
          status: "rejected",
          decisionReason: "Wrong branch",
          createdAt: t2,
          decidedAt: t3,
        },
      ],
      new Set(["req-bank"]),
    );

    expect(statuses.find((row) => row.tabSection === "personal")).toMatchObject({
      status: "pending",
      modifiedFields: ["city"],
      acknowledged: false,
    });
    expect(statuses.find((row) => row.tabSection === "job")).toMatchObject({
      status: "approved",
      modifiedFields: ["primaryWorkLocation"],
      acknowledged: false,
    });
    const afterAckJob = summarizeProfileChangeStatuses(
      [
        {
          id: "req-job",
          section: "job",
          payload: { primaryWorkLocation: "BLR" },
          status: "approved",
          decisionReason: null,
          createdAt: t1,
          decidedAt: t2,
        },
      ],
      new Set(["req-job"]),
    );
    expect(afterAckJob[0]).toMatchObject({
      status: "approved",
      modifiedFields: ["primaryWorkLocation"],
      acknowledged: true,
    });
    expect(statuses.find((row) => row.tabSection === "identity")).toMatchObject({
      id: "req-identity",
      status: "rejected",
      modifiedFields: ["governmentId"],
      acknowledged: false,
      decisionReason: "Blurred copy",
    });
    expect(statuses.find((row) => row.tabSection === "bank")).toMatchObject({
      id: "req-bank",
      status: "rejected",
      modifiedFields: ["bankName"],
      acknowledged: true,
    });
  });

  it("rejects blank or dial-code-only phone numbers in personal profile payloads", () => {
    expect(hasValidPhoneDigits("")).toBe(false);
    expect(hasValidPhoneDigits("+91")).toBe(false);
    expect(hasValidPhoneDigits("+91 123")).toBe(false);
    expect(hasValidPhoneDigits("+91 9876543210")).toBe(true);

    const parsed = employeeSelfProfileSchema.safeParse({
      section: "personal",
      firstName: "Pavan",
      lastName: "Daravath",
      phone: "+91",
      dateOfBirth: "2005-01-01",
      emergencyContactName: "Ravi",
      emergencyContactPhone: "+91 9876543210",
    });
    expect(parsed.success).toBe(false);
  });

  it("loads AuditLog acknowledgements for both approved and rejected decisions and computes overlaid missingFields", async () => {
    const t1 = new Date("2026-06-01T10:00:00.000Z");
    const db = {
      profileChangeRequest: {
        findMany: async () => [
          {
            id: "req-approved",
            section: "identity",
            status: "approved",
            payload: { identityDocumentType: "passport" },
            decisionReason: null,
            createdAt: t1,
            decidedAt: t1,
          },
          {
            id: "req-rejected",
            section: "personal",
            status: "rejected",
            payload: { city: "Pune" },
            decisionReason: "Verify city",
            createdAt: t1,
            decidedAt: t1,
          },
        ],
      },
      auditLog: {
        findMany: async ({
          where,
        }: {
          where: { organizationId: string; resourceType: string; resourceId: { in: string[] } };
        }) => {
          expect(where.resourceId.in).toEqual(["req-approved", "req-rejected"]);
          return [{ resourceId: "req-approved" }];
        },
      },
    };

    const statuses = await loadProfileSectionStatuses(db, "org-1", "mem-1");
    expect(statuses.find((row) => row.tabSection === "identity")?.acknowledged).toBe(true);
    expect(statuses.find((row) => row.tabSection === "personal")?.acknowledged).toBe(false);

    const overlaid = applyPendingProfileOverlay(
      {
        user: { firstName: "Pavan", lastName: "Daravath", phone: null },
        profile: {
          dateOfBirth: null,
          emergencyContactName: null,
          emergencyContactPhone: null,
        },
      },
      [
        {
          section: "personal",
          payload: {
            phone: "+91 9876543210",
            dateOfBirth: "2000-01-01",
            emergencyContactName: "Ravi",
            emergencyContactPhone: "+91 9123456789",
          },
        },
      ],
    );
    expect(
      missingEmployeeProfileFieldLabels({
        phone: overlaid.user.phone,
        dateOfBirth: overlaid.profile.dateOfBirth as string,
        emergencyContactName: overlaid.profile.emergencyContactName as string,
        emergencyContactPhone: overlaid.profile.emergencyContactPhone as string,
      }),
    ).toEqual([]);
  });

  it("groups related profile change sections per tab and breaks decided-row ties deterministically", () => {
    expect(sectionsForProfileTab("bank").toSorted()).toEqual(["bank", "statutory"]);
    expect(sectionsForProfileTab("statutory").toSorted()).toEqual(["bank", "statutory"]);
    expect(sectionsForProfileTab("personal")).toEqual(["personal"]);

    const sameTime = new Date("2026-06-02T10:00:00.000Z");
    const summarized = summarizeProfileChangeStatuses(
      [
        {
          id: "req-a",
          section: "statutory",
          status: "approved",
          payload: { taxIdentifier: "ABCDE1234F" },
          decisionReason: null,
          createdAt: sameTime,
          decidedAt: sameTime,
        },
        {
          id: "req-b",
          section: "bank",
          status: "rejected",
          payload: { bankName: "HDFC" },
          decisionReason: "Bad IFSC",
          createdAt: sameTime,
          decidedAt: sameTime,
        },
      ],
      new Set(["req-b"]),
    );
    expect(summarized).toHaveLength(1);
    expect(summarized[0]?.id).toBe("req-b");
    expect(summarized[0]?.acknowledged).toBe(true);
  });

  it("merges unacknowledged document decision notices per tab section and clears after acknowledgement", async () => {
    const t2 = new Date("2026-06-02T12:00:00.000Z");
    const db = {
      auditLog: {
        findMany: async ({ where }: { where: { resourceType: string } }) => {
          if (where.resourceType === "profile_doc_decision") {
            return [
              {
                id: 99n,
                resourceId: "mem-1:bank:doc-1",
                action: "REJECT",
                metadata: { tabSection: "bank", decision: "rejected", reason: "Blurry scan" },
                createdAt: t2,
              },
            ];
          }
          return [];
        },
      },
    };
    const merged = await mergeProfileDocumentDecisionStatuses(db, "org-1", "mem-1", []);
    expect(merged).toEqual([
      {
        id: "docdec:99",
        section: "bank",
        tabSection: "bank",
        status: "rejected",
        modifiedFields: [],
        acknowledged: false,
        decisionReason: "Blurry scan",
        createdAt: t2.toISOString(),
        decidedAt: t2.toISOString(),
      },
    ]);

    const ackedDb = {
      auditLog: {
        findMany: async ({ where }: { where: { resourceType: string } }) => {
          if (where.resourceType === "profile_doc_decision") {
            return [
              {
                id: 99n,
                resourceId: "mem-1:bank:doc-1",
                action: "REJECT",
                metadata: { tabSection: "bank", decision: "rejected", reason: "Blurry scan" },
                createdAt: t2,
              },
            ];
          }
          return [{ resourceId: "docdec:99" }];
        },
      },
    };
    const approvedDb = {
      auditLog: {
        findMany: async ({ where }: { where: { resourceType: string } }) => {
          if (where.resourceType === "profile_doc_decision") {
            return [
              {
                id: 100n,
                resourceId: "mem-1:bank:doc-2",
                action: "APPROVE",
                metadata: {
                  tabSection: "bank",
                  decision: "approved",
                  documentId: "doc-2",
                  reason: null,
                },
                createdAt: t2,
              },
              {
                id: 99n,
                resourceId: "mem-1:bank:doc-1",
                action: "REJECT",
                metadata: { tabSection: "bank", decision: "rejected", reason: "Blurry scan" },
                createdAt: t2,
              },
            ];
          }
          return [];
        },
      },
    };
    const mergedApproved = await mergeProfileDocumentDecisionStatuses(
      approvedDb,
      "org-1",
      "mem-1",
      [],
    );
    expect(mergedApproved).toEqual([
      {
        id: "docdec:100",
        section: "bank",
        tabSection: "bank",
        status: "approved",
        modifiedFields: ["doc-2"],
        acknowledged: false,
        decisionReason: null,
        createdAt: t2.toISOString(),
        decidedAt: t2.toISOString(),
      },
    ]);

    const ackedMerged = await mergeProfileDocumentDecisionStatuses(ackedDb, "org-1", "mem-1", []);
    expect(ackedMerged[0]?.acknowledged).toBe(true);

    const pendingPlusRejectedDoc = await mergeProfileDocumentDecisionStatuses(
      db,
      "org-1",
      "mem-1",
      [
        {
          id: "req-pending-bank",
          section: "bank",
          tabSection: "bank",
          status: "pending",
          modifiedFields: ["bankName"],
          acknowledged: false,
          decisionReason: null,
          createdAt: "2026-06-02T11:00:00.000Z",
          decidedAt: null,
        },
      ],
    );
    expect(pendingPlusRejectedDoc.map((entry) => entry.status)).toEqual(["pending", "rejected"]);

    const oldAckedPlusNewRejectedDoc = await mergeProfileDocumentDecisionStatuses(
      db,
      "org-1",
      "mem-1",
      [
        {
          id: "req-old-approved",
          section: "bank",
          tabSection: "bank",
          status: "approved",
          modifiedFields: ["bankName"],
          acknowledged: true,
          decisionReason: null,
          createdAt: "2026-06-02T12:00:00.000Z",
          decidedAt: "2026-06-02T12:05:00.000Z",
        },
      ],
    );
    expect(oldAckedPlusNewRejectedDoc).toHaveLength(1);
    expect(oldAckedPlusNewRejectedDoc[0]?.id).toBe("docdec:99");
    expect(oldAckedPlusNewRejectedDoc[0]?.status).toBe("rejected");

    const mixedUnackedApprovedPlusRejectedDoc = await mergeProfileDocumentDecisionStatuses(
      db,
      "org-1",
      "mem-1",
      [
        {
          id: "req-new-approved",
          section: "bank",
          tabSection: "bank",
          status: "approved",
          modifiedFields: ["bankName"],
          acknowledged: false,
          decisionReason: null,
          createdAt: "2026-06-02T12:00:00.000Z",
          decidedAt: "2026-06-02T12:05:00.000Z",
        },
      ],
    );
    expect(mixedUnackedApprovedPlusRejectedDoc.map((entry) => entry.status)).toEqual([
      "approved",
      "rejected",
    ]);
  });
});

describe("pending custom field overlay", () => {
  const pending = [{ payload: { "custom.passport_number": "Z7654321", city: "Pune" } }];

  it("shows queued custom values over saved ones", () => {
    expect(
      applyPendingCustomFieldOverlay({ passport_number: "K1234567", blood_type: "O+" }, pending),
    ).toEqual({ passport_number: "Z7654321", blood_type: "O+" });
  });

  it("keeps custom keys out of the profile overlay", () => {
    const overlaid = applyPendingProfileOverlay({ user: {}, profile: {} }, pending);
    expect(overlaid.profile).toEqual({ city: "Pune" });
  });
});
