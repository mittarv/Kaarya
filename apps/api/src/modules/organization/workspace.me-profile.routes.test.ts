import type { Request, Response } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    membership: { findUnique: vi.fn(), count: vi.fn(), update: vi.fn() },
    profileChangeRequest: {
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    employeeProfile: { upsert: vi.fn(), findUnique: vi.fn() },
    user: { findUnique: vi.fn(), update: vi.fn() },
    employeeIdentityDocument: { count: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db, Prisma: {} }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Actor",
  snapshotDiff: vi.fn(() => ({})),
  writeAuditLog: vi.fn(),
}));
vi.mock("../notifications/events/profile-changes.js", () => ({
  notifyProfileChangeSubmitted: vi.fn(),
}));
vi.mock("../notifications/events/documents.js", () => ({
  notifyDocumentUploaded: vi.fn(),
}));
vi.mock("../notifications/in-app.js", () => ({
  notifyOrgAdmins: vi.fn(),
}));
vi.mock("../employees/request-index.js", () => ({
  reindexRequestSources: vi.fn(),
  withRequestIndex: (_src: string, fn: unknown) => fn,
}));

import workspaceRouter from "./workspace.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const patchProfileHandler = (() => {
  const layer = (workspaceRouter.stack as Layer[]).find(
    (row) => row.route?.path === "/me/profile" && row.route.methods.patch,
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
})();

const makeRes = () => ({
  statusCode: 200,
  body: null as unknown,
  status(code: number) {
    this.statusCode = code;
    return this;
  },
  json(payload: unknown) {
    this.body = payload;
    return this;
  },
});

const callPatchProfile = async (reqOverrides: Record<string, unknown> = {}) => {
  const res = makeRes();
  await patchProfileHandler(
    {
      organizationId: "org-1",
      membershipId: "mem-1",
      membershipRole: "org_admin",
      platformEntityAccessActive: false,
      permissions: ["profile.edit", "people.edit"],
      user: {
        id: "u-1",
        firstName: "Test",
        lastName: "User",
        email: "test@example.com",
        isPlatformSuperadmin: false,
      },
      body: { section: "job", workLocation: "Remote", employmentType: "Full-time" },
      ...reqOverrides,
    } as never,
    res as never,
  );
  return res;
};

const baseMembership = {
  id: "mem-1",
  userId: "u-1",
  organizationId: "org-1",
  roleSlug: "org_admin",
  isEmployed: true,
  profileComplete: true,
  workLocation: "Office",
  employmentType: "Full-time",
  user: {
    id: "u-1",
    firstName: "Test",
    lastName: "User",
    email: "test@example.com",
    phone: "9876543210",
    avatarUrl: null,
  },
  profile: {
    dateOfBirth: new Date("1995-01-01T00:00:00Z"),
    gender: "other",
    addressLine1: "Line 1",
    city: "Hyderabad",
    country: "India",
    emergencyContactName: "EC",
    emergencyContactPhone: "9876543211",
    bankAccountHolderName: "Test User",
    bankAccountNumber: "11112222",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  db.membership.findUnique.mockResolvedValue({ ...baseMembership });
  db.membership.update.mockResolvedValue({
    ...baseMembership,
    workLocation: "Remote",
    employmentType: "Full-time",
  });
  db.profileChangeRequest.findFirst.mockResolvedValue(null);
  db.profileChangeRequest.updateMany.mockResolvedValue({ count: 0 });
  db.profileChangeRequest.create.mockResolvedValue({
    id: "pcr-1",
    createdAt: new Date("2026-01-15T00:00:00Z"),
  });
  db.employeeProfile.upsert.mockResolvedValue({});
  db.employeeProfile.findUnique.mockResolvedValue(baseMembership.profile);
  db.user.findUnique.mockResolvedValue(baseMembership.user);
  db.employeeIdentityDocument.count.mockResolvedValue(0);
});

describe("PATCH /me/profile job section authorization", () => {
  it("allows sole Entity Admin to update own job details directly", async () => {
    db.membership.count.mockResolvedValue(1);
    const res = await callPatchProfile();
    expect(res.statusCode).toBe(200);
    expect(db.membership.update).toHaveBeenCalledTimes(1);
  });

  it("blocks multi-admin Entity Admin from directly updating own job details", async () => {
    db.membership.count.mockResolvedValue(2);
    const res = await callPatchProfile();
    expect(res.statusCode).toBe(403);
    expect(db.membership.update).not.toHaveBeenCalled();
  });

  it("allows eligible Platform SuperAdmin with member roleSlug to update own job details directly", async () => {
    db.membership.findUnique.mockResolvedValue({ ...baseMembership, roleSlug: "member" });
    db.membership.count.mockResolvedValue(2);
    const res = await callPatchProfile({
      platformEntityAccessActive: true,
      user: { ...baseMembership.user, isPlatformSuperadmin: true },
    });
    expect(res.statusCode).toBe(200);
    expect(db.membership.update).toHaveBeenCalledTimes(1);
  });

  it("blocks ineligible Platform SuperAdmin in multi-admin entity from bypassing job guard", async () => {
    db.membership.count.mockResolvedValue(2);
    const res = await callPatchProfile({
      platformEntityAccessActive: false,
      user: { ...baseMembership.user, isPlatformSuperadmin: true },
    });
    expect(res.statusCode).toBe(403);
    expect(db.membership.update).not.toHaveBeenCalled();
  });

  it("preserves job-update behavior for non-org_admin users with people.edit", async () => {
    db.membership.findUnique.mockResolvedValue({ ...baseMembership, roleSlug: "hr" });
    const res = await callPatchProfile({ membershipRole: "hr" });
    expect(res.statusCode).toBe(200);
    expect(db.membership.update).toHaveBeenCalledTimes(1);
  });
});

describe("PATCH /me/profile bank section approval routing", () => {
  const bankBody = {
    section: "bank",
    bankAccountHolderName: "Test User",
    bankAccountNumber: "99998888",
  };

  it("directly updates bank details for sole Entity Admin without creating ProfileChangeRequest", async () => {
    db.membership.count.mockResolvedValue(1);
    const res = await callPatchProfile({ body: bankBody });
    expect(res.statusCode).toBe(200);
    expect(db.profileChangeRequest.create).not.toHaveBeenCalled();
    expect(db.employeeProfile.upsert).toHaveBeenCalledTimes(1);
  });

  it("creates ProfileChangeRequest for multi-admin Entity Admin bank update", async () => {
    db.membership.count.mockResolvedValue(2);
    const res = await callPatchProfile({ body: bankBody });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ data: { pendingApproval: true } });
    expect(db.profileChangeRequest.create).toHaveBeenCalledTimes(1);
    expect(db.employeeProfile.upsert).not.toHaveBeenCalled();
  });

  it("directly updates bank details for eligible Platform SuperAdmin with member roleSlug", async () => {
    db.membership.findUnique.mockResolvedValue({ ...baseMembership, roleSlug: "member" });
    db.membership.count.mockResolvedValue(2);
    const res = await callPatchProfile({
      platformEntityAccessActive: true,
      user: { ...baseMembership.user, isPlatformSuperadmin: true },
      body: bankBody,
    });
    expect(res.statusCode).toBe(200);
    expect(db.profileChangeRequest.create).not.toHaveBeenCalled();
    expect(db.employeeProfile.upsert).toHaveBeenCalledTimes(1);
  });

  it("creates ProfileChangeRequest for ineligible Platform SuperAdmin with member roleSlug", async () => {
    db.membership.findUnique.mockResolvedValue({ ...baseMembership, roleSlug: "member" });
    const res = await callPatchProfile({
      membershipRole: "member",
      platformEntityAccessActive: false,
      user: { ...baseMembership.user, isPlatformSuperadmin: true },
      body: bankBody,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ data: { pendingApproval: true } });
    expect(db.profileChangeRequest.create).toHaveBeenCalledTimes(1);
  });
});
