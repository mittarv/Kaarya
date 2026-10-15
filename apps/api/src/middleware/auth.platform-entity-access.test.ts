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
import { permissionsForRole } from "../modules/employees/provision.js";
import {
  requireEntityEnterAccess,
  requireInstancePanel,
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

describe("requireInstancePanel('uam') for managing platform staff", () => {
  it("allows staff holding Access & Permissions", () => {
    const req = { user: staffUser(["overview", "uam"]) } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    requireInstancePanel("uam")(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(res.headersSent).toBe(false);
  });

  it("rejects staff without Access & Permissions", () => {
    const req = { user: staffUser(["organizations"]) } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    requireInstancePanel("uam")(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it("allows the instance owner", () => {
    const req = {
      user: { ...staffUser([]), id: "owner-1", isInstanceOwner: true },
    } as AuthedRequest;
    const res = mockRes();
    const next = vi.fn();

    requireInstancePanel("uam")(req, res, next);

    expect(next).toHaveBeenCalledOnce();
  });
});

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

    membershipFindUnique.mockResolvedValue(null);

    await requireOrgMember(req, res, next);

    expect(next).toHaveBeenCalledOnce();
    expect(membershipFindUnique).toHaveBeenCalled();
    expect(req.membershipRole).toBe("org_admin");
    expect(req.membershipId).toBeUndefined();
    expect(req.platformEntityAccessActive).toBe(true);
    expect(req.permissions).toEqual([...ALL_PERMISSIONS]);
    expect(req.user?.auditAsOrganizationSuperadmin).toBe(true);
  });

  it("attaches an existing membership and keeps full admin permissions", async () => {
    organizationFindUnique.mockResolvedValue({
      id: "org-1",
      name: "Acme",
      slug: "acme",
      subdomain: "acme",
      status: "ACTIVE",
      logoUrl: null,
    } as never);
    membershipFindUnique.mockResolvedValue({
      id: "mem-1",
      roleSlug: "org_admin",
      isEmployed: true,
      employmentStatus: "active",
      profileComplete: false,
      organizationId: "org-1",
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
    expect(req.membershipId).toBe("mem-1");
    expect(req.membershipRole).toBe("org_admin");
    expect(req.platformEntityAccessActive).toBe(true);
    expect(req.permissions).toEqual([...ALL_PERMISSIONS]);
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

describe("requireOrgMember entity sign-in by someone who may enter any entity", () => {
  const activeOrg = {
    id: "org-1",
    name: "Acme",
    slug: "acme",
    subdomain: "acme",
    status: "ACTIVE",
    logoUrl: null,
  };
  const employeeMembership = {
    id: "mem-1",
    roleSlug: "member",
    designationId: "job-1",
    isEmployed: true,
    employmentStatus: "active",
    profileComplete: true,
    organizationId: "org-1",
    lastWorkingDay: null,
    organization: activeOrg,
  };
  const signIn = (user: AuthedRequest["user"]) =>
    ({
      header: (name: string) => (name === "x-organization-id" ? "org-1" : undefined),
      params: {},
      platformEntityAccess: null,
      user,
    }) as AuthedRequest;

  beforeEach(() => {
    organizationFindUnique.mockReset();
    membershipFindUnique.mockReset();
    vi.mocked(permissionsForRole).mockReset();
  });

  it("keeps full admin powers for the instance owner signed in as an employee", async () => {
    organizationFindUnique.mockResolvedValue(activeOrg as never);
    membershipFindUnique.mockResolvedValue(employeeMembership as never);
    const req = signIn({ ...staffUser([]), id: "owner-1", isInstanceOwner: true });
    const next = vi.fn();

    await requireOrgMember(req, mockRes(), next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.membershipId).toBe("mem-1");
    expect(req.platformEntityAccessActive).toBe(true);
    expect(req.permissions).toEqual([...ALL_PERMISSIONS]);
    expect(req.user?.auditAsOrganizationSuperadmin).toBeUndefined();
    expect(req.user?.auditWithOrganizationSuperadminPowers).toBe(true);
    expect(permissionsForRole).not.toHaveBeenCalled();
  });

  it("keeps full admin powers for staff holding Access & Permissions", async () => {
    organizationFindUnique.mockResolvedValue(activeOrg as never);
    membershipFindUnique.mockResolvedValue(employeeMembership as never);
    const req = signIn(staffUser(["uam"]));
    const next = vi.fn();

    await requireOrgMember(req, mockRes(), next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.permissions).toEqual([...ALL_PERMISSIONS]);
  });

  it("uses the membership's own permissions for staff without Access & Permissions", async () => {
    membershipFindUnique.mockResolvedValue(employeeMembership as never);
    vi.mocked(permissionsForRole).mockResolvedValue(["space.view"] as never);
    const req = signIn(staffUser(["organizations"]));
    const next = vi.fn();

    await requireOrgMember(req, mockRes(), next);

    expect(next).toHaveBeenCalledOnce();
    expect(req.platformEntityAccessActive).toBe(false);
    expect(req.permissions).toEqual(["space.view"]);
  });

  it("still blocks an ended membership", async () => {
    membershipFindUnique.mockResolvedValue({
      ...employeeMembership,
      employmentStatus: "exited",
    } as never);
    const req = signIn({ ...staffUser([]), id: "owner-1", isInstanceOwner: true });
    const res = mockRes();
    const next = vi.fn();

    await requireOrgMember(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
    expect(req.platformEntityAccessActive).not.toBe(true);
  });
});
