import { describe, expect, it, vi, beforeEach } from "vitest";
import type { Response } from "express";
import { ALL_PERMISSIONS } from "../lib/permissions.js";

vi.mock("../lib/prisma.js", () => ({
  prisma: {
    organization: {
      findUnique: vi.fn(),
    },
    membership: {
      findUnique: vi.fn(),
    },
  },
}));

vi.mock("../modules/employees/provision.js", () => ({
  permissionsForRole: vi.fn(),
}));

import { prisma } from "../lib/prisma.js";
import {
  requireEntityEnterAccess,
  requireInstanceOwner,
  requireOrgMember,
  type AuthedRequest,
} from "./auth.js";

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

describe("requireInstanceOwner", () => {
  it("rejects panel staff who are not the organization superadmin", () => {
    const req = {
      user: {
        id: "staff-1",
        email: "staff@example.com",
        firstName: "Staff",
        lastName: "Member",
        isPlatformSuperadmin: true,
        isInstanceOwner: false,
        instancePanels: ["organizations"],
        colorScheme: null,
      },
    } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    requireInstanceOwner(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(res.body).toMatchObject({
      success: false,
      message: expect.stringMatching(/organization superadmin/i),
    });
  });

  it("allows the instance owner", () => {
    const req = {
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

    requireInstanceOwner(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.headersSent).toBe(false);
  });
});

const staffUser = (instancePanels: string[]) =>
  ({
    id: "staff-1",
    email: "staff@example.com",
    firstName: "Staff",
    lastName: "Member",
    isPlatformSuperadmin: true,
    isInstanceOwner: false,
    instancePanels,
    colorScheme: null,
  }) as AuthedRequest["user"];

describe("requireEntityEnterAccess", () => {
  it("allows staff holding Access & Permissions", () => {
    const req = { user: staffUser(["organizations", "uam"]) } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    requireEntityEnterAccess(req, res, next);

    expect(next).toHaveBeenCalledOnce();
  });

  it("rejects staff without Access & Permissions", () => {
    const req = { user: staffUser(["organizations"]) } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    requireEntityEnterAccess(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });
});

describe("requireOrgMember platform entity access", () => {
  beforeEach(() => {
    organizationFindUnique.mockReset();
    membershipFindUnique.mockReset();
  });

  it("grants all permissions when the claim matches the organization header", async () => {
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
    expect(membershipFindUnique).not.toHaveBeenCalled();
    expect(req.membershipRole).toBe("org_admin");
    expect(req.membershipId).toBeUndefined();
    expect(req.platformEntityAccessActive).toBe(true);
    expect(req.permissions).toEqual([...ALL_PERMISSIONS]);
    expect(req.user?.auditAsOrganizationSuperadmin).toBe(true);
  });

  it("grants full access to staff holding Access & Permissions", async () => {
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
      user: staffUser(["organizations", "uam"]),
    } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    await requireOrgMember(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.platformEntityAccessActive).toBe(true);
    expect(req.permissions).toEqual([...ALL_PERMISSIONS]);
  });

  it("ignores the entity claim for staff without Access & Permissions", async () => {
    membershipFindUnique.mockResolvedValue(null);

    const req = {
      header: (name: string) => (name === "x-organization-id" ? "org-1" : undefined),
      params: {},
      platformEntityAccess: { organizationId: "org-1" },
      user: staffUser(["organizations"]),
    } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    await requireOrgMember(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(organizationFindUnique).not.toHaveBeenCalled();
    expect(req.platformEntityAccessActive).not.toBe(true);
  });

  it("rejects a mismatched organization header and falls through to membership lookup", async () => {
    membershipFindUnique.mockResolvedValue(null);

    const req = {
      header: (name: string) => (name === "x-organization-id" ? "org-other" : undefined),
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

    expect(next).not.toHaveBeenCalled();
    expect(organizationFindUnique).not.toHaveBeenCalled();
    expect(membershipFindUnique).toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(req.platformEntityAccessActive).not.toBe(true);
    expect(req.permissions).toBeUndefined();
  });
});
