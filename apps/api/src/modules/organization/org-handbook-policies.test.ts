import { describe, expect, it } from "vitest";
import {
  normalizeHandbookPolicyIds,
  validateHandbookPolicyAttachIds,
} from "./org-handbook-policies.js";

describe("normalizeHandbookPolicyIds", () => {
  it("trims, drops empties, and dedupes", () => {
    expect(normalizeHandbookPolicyIds([" a ", "b", "a", "", "b", "c"])).toEqual(["a", "b", "c"]);
  });
});

describe("validateHandbookPolicyAttachIds", () => {
  it("allows already-attached inactive templates", () => {
    const result = validateHandbookPolicyAttachIds(
      ["t1"],
      [{ id: "t1", status: "inactive", deletedAt: null }],
      ["t1"],
    );
    expect(result).toEqual({ ok: true });
  });

  it("rejects newly attaching inactive templates", () => {
    const result = validateHandbookPolicyAttachIds(
      ["t1"],
      [{ id: "t1", status: "inactive", deletedAt: null }],
      [],
    );
    expect(result.ok).toBe(false);
  });

  it("rejects missing templates", () => {
    const result = validateHandbookPolicyAttachIds(["missing"], [], []);
    expect(result.ok).toBe(false);
  });
});

/** Documents the rematerialize decision used by ensureAttached / archive cleanup. */
describe("handbook attachment liveness", () => {
  const isLiveAttachment = (row: {
    companyPolicyId: string | null;
    companyPolicy: { deletedAt: Date | null } | null;
  }) => Boolean(row.companyPolicyId && row.companyPolicy && !row.companyPolicy.deletedAt);

  it("treats archived linked policies as not attached", () => {
    expect(
      isLiveAttachment({
        companyPolicyId: "p1",
        companyPolicy: { deletedAt: new Date() },
      }),
    ).toBe(false);
  });

  it("treats live linked policies as attached", () => {
    expect(
      isLiveAttachment({
        companyPolicyId: "p1",
        companyPolicy: { deletedAt: null },
      }),
    ).toBe(true);
  });

  it("treats nulled companyPolicyId as not attached", () => {
    expect(isLiveAttachment({ companyPolicyId: null, companyPolicy: null })).toBe(false);
  });
});
