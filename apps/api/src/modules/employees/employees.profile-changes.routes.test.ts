import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    membership: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), update: vi.fn() },
    profileChangeRequest: { findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
    user: { update: vi.fn(), findUnique: vi.fn() },
    employeeProfile: { upsert: vi.fn(), findUnique: vi.fn() },
    employeeIdentityDocument: { count: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db, Prisma: {} }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Actor",
  logSensitiveRead: vi.fn(),
  snapshotDiff: vi.fn(() => ({})),
  writeAuditLog: vi.fn(),
}));
vi.mock("../notifications/events/profile-changes.js", () => ({
  notifyProfileChangeDecided: vi.fn(),
}));
vi.mock("./request-index.js", () => ({
  reindexRequestSource: vi.fn(),
  withRequestIndex: (_source: string, fn: unknown) => fn,
}));

import employeesRouter from "./employees.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const handlerFor = (router: Router, method: "get" | "post", path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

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

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  db.membership.findFirst.mockResolvedValue({
    id: "mem-admin",
    userId: "u-admin",
    roleSlug: "org_admin",
    user: { firstName: "Admin", lastName: "One", email: "admin@example.com", phone: "9876543210" },
    profile: null,
  });
  db.profileChangeRequest.findFirst.mockResolvedValue({
    id: "pcr-1",
    organizationId: "org-1",
    membershipId: "mem-admin",
    section: "personal",
    payload: { city: "Bangalore" },
    status: "pending",
    createdAt: new Date("2026-01-15T00:00:00Z"),
  });
  db.profileChangeRequest.updateMany.mockResolvedValue({ count: 1 });
  db.employeeProfile.findUnique.mockResolvedValue(null);
  db.user.findUnique.mockResolvedValue({ phone: "9876543210" });
  db.employeeIdentityDocument.count.mockResolvedValue(0);
});

describe("profile-changes decision and queue self-approval rules", () => {
  it("allows sole Entity Admin to approve or reject their own profile change request", async () => {
    db.membership.count.mockResolvedValue(1);

    const res = makeRes();
    await handlerFor(
      employeesRouter,
      "post",
      "/:id/profile-changes/:requestId/decision",
    )(
      {
        params: { id: "mem-admin", requestId: "pcr-1" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["people.edit"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: { decision: "approved" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
  });

  it("blocks multi-admin Entity Admin from approving or rejecting their own profile change request", async () => {
    db.membership.count.mockResolvedValue(2);

    const res = makeRes();
    await handlerFor(
      employeesRouter,
      "post",
      "/:id/profile-changes/:requestId/decision",
    )(
      {
        params: { id: "mem-admin", requestId: "pcr-1" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["people.edit"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: { decision: "rejected", reason: "No" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(403);
    expect(db.profileChangeRequest.updateMany).not.toHaveBeenCalled();
  });

  it("allows eligible Platform SuperAdmin to approve another user's profile change request", async () => {
    const res = makeRes();
    await handlerFor(
      employeesRouter,
      "post",
      "/:id/profile-changes/:requestId/decision",
    )(
      {
        params: { id: "mem-admin", requestId: "pcr-1" },
        organizationId: "org-1",
        membershipId: "mem-sa",
        membershipRole: "org_admin",
        platformEntityAccessActive: true,
        permissions: ["people.edit"],
        user: { id: "u-sa", isPlatformSuperadmin: true },
        body: { decision: "approved" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
  });

  it("excludes own pending profile change requests from GET /profile-changes when 2+ admins exist", async () => {
    db.membership.count.mockResolvedValue(2);
    db.profileChangeRequest.findMany.mockResolvedValueOnce([]);
    db.membership.findMany.mockResolvedValueOnce([]);

    const res = makeRes();
    await handlerFor(
      employeesRouter,
      "get",
      "/profile-changes",
    )(
      {
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["people.edit"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(db.profileChangeRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          membershipId: { not: "mem-admin" },
        }),
      }),
    );
  });

  it("marks bankVerificationStatus as verified when an employee bank change request is approved", async () => {
    db.membership.findFirst.mockResolvedValueOnce({
      id: "mem-emp",
      userId: "u-emp",
      roleSlug: "employee",
      user: {
        firstName: "Pavan",
        lastName: "Kumar",
        email: "pavan@example.com",
        phone: "9876543210",
      },
      profile: {
        bankAccountHolderName: "pavan",
        bankAccountNumber: "1234",
        bankVerificationStatus: "unverified",
      },
    });
    db.profileChangeRequest.findFirst.mockResolvedValueOnce({
      id: "pcr-bank",
      organizationId: "org-1",
      membershipId: "mem-emp",
      section: "bank",
      payload: {
        bankAccountHolderName: "pavan",
        bankName: "punb bank",
        bankAccountNumber: "4090",
        bankCode: "punb",
        bankBranch: "suryapett",
        bankAccountType: "Savings",
      },
      status: "pending",
      createdAt: new Date("2026-01-15T00:00:00Z"),
    });

    const res = makeRes();
    await handlerFor(
      employeesRouter,
      "post",
      "/:id/profile-changes/:requestId/decision",
    )(
      {
        params: { id: "mem-emp", requestId: "pcr-bank" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["people.edit"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: { decision: "approved" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(db.employeeProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          bankAccountNumber: "4090",
          bankVerificationStatus: "verified",
        }),
      }),
    );
  });

  it("marks identityVerificationStatus as verified when an identity change request is approved", async () => {
    db.membership.findFirst.mockResolvedValueOnce({
      id: "mem-emp",
      userId: "u-emp",
      roleSlug: "employee",
      user: {
        firstName: "Pavan",
        lastName: "Kumar",
        email: "pavan@example.com",
        phone: "9876543210",
      },
      profile: {
        identityDocumentType: "pan",
        governmentId: "OLD1234",
        identityVerificationStatus: "unverified",
      },
    });
    db.profileChangeRequest.findFirst.mockResolvedValueOnce({
      id: "pcr-id",
      organizationId: "org-1",
      membershipId: "mem-emp",
      section: "identity",
      payload: {
        identityDocumentType: "aadhaar",
        governmentId: "44837960459",
      },
      status: "pending",
      createdAt: new Date("2026-01-15T00:00:00Z"),
    });

    const res = makeRes();
    await handlerFor(
      employeesRouter,
      "post",
      "/:id/profile-changes/:requestId/decision",
    )(
      {
        params: { id: "mem-emp", requestId: "pcr-id" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["people.edit"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: { decision: "approved" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(db.employeeProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          governmentId: "44837960459",
          identityVerificationStatus: "verified",
        }),
      }),
    );
  });

  it("revises bankVerificationStatus to unverified when an employee bank change request is rejected", async () => {
    db.membership.findFirst.mockResolvedValueOnce({
      id: "mem-emp",
      userId: "u-emp",
      roleSlug: "employee",
      user: {
        firstName: "Pavan",
        lastName: "Kumar",
        email: "pavan@example.com",
        phone: "9876543210",
      },
      profile: {
        bankAccountHolderName: "pavan",
        bankAccountNumber: "4090",
        bankVerificationStatus: "verified",
      },
    });
    db.profileChangeRequest.findFirst.mockResolvedValueOnce({
      id: "pcr-bank-reject",
      organizationId: "org-1",
      membershipId: "mem-emp",
      section: "bank",
      payload: {
        bankAccountHolderName: "pavan d",
        bankAccountNumber: "70321",
      },
      status: "pending",
      createdAt: new Date("2026-01-15T00:00:00Z"),
    });

    const res = makeRes();
    await handlerFor(
      employeesRouter,
      "post",
      "/:id/profile-changes/:requestId/decision",
    )(
      {
        params: { id: "mem-emp", requestId: "pcr-bank-reject" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["people.edit"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: { decision: "rejected", reason: "Mismatch" },
      } as never,
      res as never,
    );

    expect(res.statusCode).toBe(200);
    expect(db.employeeProfile.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { bankVerificationStatus: "unverified" },
      }),
    );
  });
});
