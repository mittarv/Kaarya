import { describe, expect, it } from "vitest";
import { normalizeVerificationStatus, pendingVerificationWhere } from "./employee-documents.js";

describe("pendingVerificationWhere", () => {
  it("limits the queue to in-scope memberships and excludes the reviewer", () => {
    expect(
      pendingVerificationWhere({
        organizationId: "org",
        membershipIds: ["m1"],
        viewerUserId: "u1",
      }),
    ).toEqual({
      organizationId: "org",
      verificationStatus: "pending",
      membershipId: { in: ["m1"] },
      membership: { userId: { not: "u1" } },
    });
  });

  it("stays org-wide when the scope is null and still excludes the reviewer", () => {
    const where = pendingVerificationWhere({
      organizationId: "org",
      membershipIds: null,
      viewerUserId: "u1",
    });
    expect(where).not.toHaveProperty("membershipId");
    expect(where.membership).toEqual({ userId: { not: "u1" } });
  });

  it("matches nothing when the scope list is empty", () => {
    expect(
      pendingVerificationWhere({
        organizationId: "org",
        membershipIds: [],
        viewerUserId: null,
      }).membershipId,
    ).toEqual({ in: [] });
  });

  it("preserves withdrawn in normalizeVerificationStatus", () => {
    expect(normalizeVerificationStatus("withdrawn")).toBe("withdrawn");
    expect(normalizeVerificationStatus("WITHDRAWN")).toBe("withdrawn");
    expect(normalizeVerificationStatus("unknown")).toBe("unverified");
  });
});
