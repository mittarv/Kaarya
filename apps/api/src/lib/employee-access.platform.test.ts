import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Response } from "express";
import { ALL_PERMISSIONS } from "../lib/permissions.js";

vi.mock("../lib/prisma.js", () => ({
  prisma: {
    organization: { findUnique: vi.fn() },
    membership: { findUnique: vi.fn() },
  },
}));

vi.mock("../modules/employees/provision.js", () => ({
  permissionsForRole: vi.fn(),
}));

import { prisma } from "../lib/prisma.js";
import { loadDirectoryViewer } from "../lib/employee-access.js";
import { requireOrgMember, type AuthedRequest } from "../middleware/auth.js";

const organizationFindUnique = vi.mocked(prisma.organization.findUnique);
const membershipFindUnique = vi.mocked(prisma.membership.findUnique);

const mockRes = () => {
  const res = {
    statusCode: 200,
    body: null as unknown,
    headersSent: false,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      this.headersSent = true;
      return this;
    },
  };
  return res as Response & { statusCode: number; body: unknown };
};

describe("loadDirectoryViewer platform entity access", () => {
  beforeEach(() => {
    organizationFindUnique.mockReset();
    membershipFindUnique.mockReset();
  });

  it("returns an org_admin viewer without querying membership", async () => {
    const req = {
      organizationId: "org-1",
      platformEntityAccessActive: true,
      membershipId: undefined,
      user: {
        id: "owner-1",
        email: "owner@example.com",
        firstName: "Org",
        lastName: "Owner",
        isPlatformSuperadmin: true,
        isInstanceOwner: true,
        instancePanels: [],
        colorScheme: null,
      },
    } as AuthedRequest;

    await expect(loadDirectoryViewer(req)).resolves.toEqual({
      membershipId: "",
      userId: "owner-1",
      departmentId: null,
      roleSlug: "org_admin",
      designationId: null,
    });
    expect(membershipFindUnique).not.toHaveBeenCalled();
  });

  it("stays organization-wide when platform access already has a membership", async () => {
    const req = {
      organizationId: "org-1",
      platformEntityAccessActive: true,
      membershipId: "mem-limited",
      user: {
        id: "owner-1",
        email: "owner@example.com",
        firstName: "Org",
        lastName: "Owner",
        isPlatformSuperadmin: true,
        isInstanceOwner: true,
        instancePanels: [],
        colorScheme: null,
      },
    } as AuthedRequest;

    await expect(loadDirectoryViewer(req)).resolves.toEqual({
      membershipId: "mem-limited",
      userId: "owner-1",
      departmentId: null,
      roleSlug: "org_admin",
      designationId: null,
    });
    expect(membershipFindUnique).not.toHaveBeenCalled();
  });

  it("lets requireOrgMember grant people access for matching claim", async () => {
    organizationFindUnique.mockResolvedValue({
      id: "org-1",
      name: "Acme",
      slug: "acme",
      subdomain: "acme",
      status: "ACTIVE",
      logoUrl: null,
    } as never);

    const req = {
      header: (name: string) => (name === "x-organization-id" ? "org-1" : undefined),
      params: {},
      platformEntityAccess: { organizationId: "org-1" },
      user: {
        id: "owner-1",
        email: "owner@example.com",
        firstName: "Org",
        lastName: "Owner",
        isPlatformSuperadmin: true,
        isInstanceOwner: true,
        instancePanels: [],
        colorScheme: null,
      },
    } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    await requireOrgMember(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.permissions).toEqual([...ALL_PERMISSIONS]);
    expect(req.platformEntityAccessActive).toBe(true);
    await expect(loadDirectoryViewer(req)).resolves.toMatchObject({
      roleSlug: "org_admin",
      userId: "owner-1",
    });
  });
});
