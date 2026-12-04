import { describe, expect, it, vi } from "vitest";
import type { AuthedRequest } from "../middleware/auth.js";
import {
  canSelfDecideRequest,
  isEligiblePlatformSuperadmin,
  isOwnRequest,
  shouldAutoApproveSelfRequest,
  shouldExcludeOwnFromQueue,
} from "./approval-policy.js";
import { countActiveOrgAdmins, DEACTIVATED_EMPLOYMENT_STATUS } from "./employee-offboard.js";

const makeReq = (overrides: Partial<AuthedRequest> = {}): AuthedRequest =>
  ({
    organizationId: "org-1",
    membershipId: "mem-1",
    membershipRole: "member",
    platformEntityAccessActive: false,
    user: {
      id: "user-1",
      email: "user@example.com",
      firstName: "Test",
      lastName: "User",
      isPlatformSuperadmin: false,
    },
    ...overrides,
  }) as AuthedRequest;

const makeDb = (adminCount: number) => ({
  membership: {
    count: vi.fn().mockResolvedValue(adminCount),
  },
});

describe("approval-policy & countActiveOrgAdmins", () => {
  describe("countActiveOrgAdmins", () => {
    it("counts active org_admin memberships in the target organization excluding exited", async () => {
      const db = makeDb(2);
      const count = await countActiveOrgAdmins(db as never, "org-1");

      expect(count).toBe(2);
      expect(db.membership.count).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          roleSlug: "org_admin",
          employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
        },
      });
    });
  });

  describe("isEligiblePlatformSuperadmin", () => {
    it("returns true only when isPlatformSuperadmin and platformEntityAccessActive are both true", () => {
      expect(
        isEligiblePlatformSuperadmin(
          makeReq({
            platformEntityAccessActive: true,
            user: {
              id: "u1",
              email: "sa@example.com",
              firstName: "SA",
              lastName: "User",
              isPlatformSuperadmin: true,
            } as AuthedRequest["user"],
          }),
        ),
      ).toBe(true);

      // Platform SuperAdmin without Owner/uam gate (platformEntityAccessActive: false)
      expect(
        isEligiblePlatformSuperadmin(
          makeReq({
            platformEntityAccessActive: false,
            user: {
              id: "u1",
              email: "sa@example.com",
              firstName: "SA",
              lastName: "User",
              isPlatformSuperadmin: true,
            } as AuthedRequest["user"],
          }),
        ),
      ).toBe(false);

      // Non-superadmin
      expect(isEligiblePlatformSuperadmin(makeReq({ platformEntityAccessActive: true }))).toBe(
        false,
      );
    });
  });

  describe("shouldAutoApproveSelfRequest", () => {
    const superAdminReq = makeReq({
      membershipId: "mem-sa",
      membershipRole: "org_admin",
      platformEntityAccessActive: true,
      user: {
        id: "u-sa",
        email: "sa@example.com",
        firstName: "SA",
        lastName: "User",
        isPlatformSuperadmin: true,
      } as AuthedRequest["user"],
    });

    it("returns true for eligible Platform SuperAdmin submitting on their own behalf", async () => {
      const db = makeDb(3);
      expect(await shouldAutoApproveSelfRequest(db as never, superAdminReq, "mem-sa")).toBe(true);
    });

    it("returns false when submitting on behalf of another employee", async () => {
      const db = makeDb(1);
      expect(await shouldAutoApproveSelfRequest(db as never, superAdminReq, "mem-other")).toBe(
        false,
      );
    });

    it("returns false for Platform SuperAdmin without Owner/uam gate", async () => {
      const db = makeDb(3);
      const ungated = makeReq({
        ...superAdminReq,
        platformEntityAccessActive: false,
      });
      expect(await shouldAutoApproveSelfRequest(db as never, ungated, "mem-sa")).toBe(false);
    });

    it("returns true for sole active Entity Admin submitting on their own behalf", async () => {
      const db = makeDb(1);
      const adminReq = makeReq({ membershipId: "mem-admin", membershipRole: "org_admin" });
      expect(await shouldAutoApproveSelfRequest(db as never, adminReq, "mem-admin")).toBe(true);
    });

    it("returns false for sole active Entity Admin submitting on behalf of another employee", async () => {
      const db = makeDb(1);
      const adminReq = makeReq({ membershipId: "mem-admin", membershipRole: "org_admin" });
      expect(await shouldAutoApproveSelfRequest(db as never, adminReq, "mem-other")).toBe(false);
    });

    it("returns false for multi-admin Entity Admin", async () => {
      const db = makeDb(2);
      const adminReq = makeReq({ membershipId: "mem-admin", membershipRole: "org_admin" });
      expect(await shouldAutoApproveSelfRequest(db as never, adminReq, "mem-admin")).toBe(false);
    });
  });

  describe("isOwnRequest & canSelfDecideRequest", () => {
    it("allows eligible Platform SuperAdmin to self-decide even with multiple Entity Admins", async () => {
      const db = makeDb(3);
      const req = makeReq({
        membershipId: "mem-sa",
        platformEntityAccessActive: true,
        user: {
          id: "u-sa",
          email: "sa@example.com",
          firstName: "SA",
          lastName: "User",
          isPlatformSuperadmin: true,
        } as AuthedRequest["user"],
      });
      expect(await canSelfDecideRequest(db as never, req, { membershipId: "mem-sa" })).toBe(true);
    });

    it("allows sole active Entity Admin (count === 1) to approve/reject their own request", async () => {
      const db = makeDb(1);
      const req = makeReq({ membershipId: "mem-admin", membershipRole: "org_admin" });
      expect(await canSelfDecideRequest(db as never, req, { membershipId: "mem-admin" })).toBe(
        true,
      );
    });

    it("blocks Entity Admin from approving/rejecting their own request when 2+ active admins exist", async () => {
      const db = makeDb(2);
      const req = makeReq({ membershipId: "mem-admin", membershipRole: "org_admin" });
      expect(await canSelfDecideRequest(db as never, req, { membershipId: "mem-admin" })).toBe(
        false,
      );
    });

    it("allows Entity Admin to approve/reject another employee's request when 2+ admins exist", async () => {
      const db = makeDb(2);
      const req = makeReq({ membershipId: "mem-admin", membershipRole: "org_admin" });
      expect(
        await canSelfDecideRequest(db as never, req, {
          membershipId: "mem-emp",
          userId: "user-emp",
        }),
      ).toBe(true);
    });

    it("blocks regular employee/HR reviewer from approving/rejecting their own request", async () => {
      const db = makeDb(1);
      const req = makeReq({ membershipId: "mem-hr", membershipRole: "hr" });
      expect(await canSelfDecideRequest(db as never, req, { membershipId: "mem-hr" })).toBe(false);
    });

    it("identifies own request by userId when membershipId is absent", () => {
      const req = makeReq({
        membershipId: undefined,
        user: { id: "u-1" } as AuthedRequest["user"],
      });
      expect(isOwnRequest(req, { userId: "u-1" })).toBe(true);
      expect(isOwnRequest(req, { userId: "u-2" })).toBe(false);
    });
  });

  describe("shouldExcludeOwnFromQueue", () => {
    it("returns false for eligible Platform SuperAdmin and sole active Entity Admin", async () => {
      const saReq = makeReq({
        platformEntityAccessActive: true,
        user: { id: "u-sa", isPlatformSuperadmin: true } as AuthedRequest["user"],
      });
      expect(await shouldExcludeOwnFromQueue(makeDb(3) as never, saReq)).toBe(false);

      const soleAdminReq = makeReq({ membershipRole: "org_admin" });
      expect(await shouldExcludeOwnFromQueue(makeDb(1) as never, soleAdminReq)).toBe(false);
    });

    it("returns true for multi-admin Entity Admin and regular reviewers", async () => {
      const multiAdminReq = makeReq({ membershipRole: "org_admin" });
      expect(await shouldExcludeOwnFromQueue(makeDb(2) as never, multiAdminReq)).toBe(true);

      const hrReq = makeReq({ membershipRole: "hr" });
      expect(await shouldExcludeOwnFromQueue(makeDb(1) as never, hrReq)).toBe(true);
    });
  });
});
