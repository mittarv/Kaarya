import { describe, expect, it, vi } from "vitest";

const { resolveOrgStructureIds } = vi.hoisted(() => ({ resolveOrgStructureIds: vi.fn() }));
vi.mock("../../lib/org-structure.js", () => ({ resolveOrgStructureIds }));

import { calculateProfileCompletionPercent } from "../../lib/profile-completion.js";
import { parseDraft, provisionMembership } from "./provision.js";

describe("parseDraft profile fields and completion", () => {
  it("preserves bank, statutory, identity, and extended personal fields from invite drafts", () => {
    const draft = parseDraft({
      firstName: "Asha",
      lastName: "Verma",
      phone: "+91 9876543210",
      employeeNumber: "EMP-0042",
      departmentId: "dept-1",
      designationId: "desig-1",
      employmentType: "Full-time",
      profile: {
        preferredName: "Asha",
        dateOfBirth: "1996-04-12",
        emergencyContactName: "Rohan Verma",
        emergencyContactPhone: "+91 9123456789",
        permanentAddressLine1: "42 MG Road",
        bankAccountHolderName: "Asha Verma",
        bankName: "HDFC Bank",
        bankCode: "HDFC0001234",
        bankBranch: "Indiranagar",
        bankAccountType: "Savings",
        bankAccountNumber: "123456789012",
        taxIdentifier: "ABCDE1234F",
        uan: "100123456789",
      },
    });

    expect(draft.profile?.bankAccountHolderName).toBe("Asha Verma");
    expect(draft.profile?.bankAccountNumber).toBe("123456789012");
    expect(draft.profile?.bankName).toBe("HDFC Bank");
    expect(draft.profile?.taxIdentifier).toBe("ABCDE1234F");
    expect(draft.profile?.preferredName).toBe("Asha");
    expect(draft.profile?.permanentAddressLine1).toBe("42 MG Road");

    expect(
      calculateProfileCompletionPercent({
        employeeNumber: draft.employeeNumber,
        departmentId: draft.departmentId,
        designationId: draft.designationId,
        employmentType: draft.employmentType,
        user: { phone: draft.phone },
        profile: draft.profile,
        documentsCount: 0,
      }),
    ).toBe(75);
  });

  it("omits unset draft profile keys so existing records are not overwritten with null", () => {
    const draft = parseDraft({
      firstName: "Asha",
      lastName: "Verma",
      profile: {
        city: "Bengaluru",
      },
    });

    expect(draft.profile?.city).toBe("Bengaluru");
    expect("bankAccountNumber" in (draft.profile ?? {})).toBe(false);
    expect("dateOfBirth" in (draft.profile ?? {})).toBe(false);
  });
});

describe("provisionMembership structure check", () => {
  it("lets an invitee join with a department or title deactivated after the invite", async () => {
    resolveOrgStructureIds.mockResolvedValue({ ok: false, message: "stop here" });
    const db = { membership: { findUnique: vi.fn().mockResolvedValue(null) } };
    await expect(
      provisionMembership(db as never, {
        userId: "u1",
        organizationId: "org",
        roleSlug: "member",
        draft: { departmentId: "dept-old", designationId: "title-old" },
      }),
    ).rejects.toThrow("stop here");
    // The invite's own values count as already held, so inactive ones are not rejected.
    expect(resolveOrgStructureIds).toHaveBeenCalledWith(
      db,
      "org",
      expect.objectContaining({ departmentId: "dept-old", designationId: "title-old" }),
      { departmentId: "dept-old", designationId: "title-old" },
    );
  });
});
