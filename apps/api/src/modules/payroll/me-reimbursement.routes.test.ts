import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, monthOtherTotal, findDuplicateOpen } = vi.hoisted(() => ({
  db: {
    reimbursementClaim: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    reimbursementCategory: { findFirst: vi.fn() },
    organization: { findUnique: vi.fn() },
    reimbursementClaimAttachment: { count: vi.fn() },
    membership: { count: vi.fn() },
    $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(db)),
  },
  monthOtherTotal: vi.fn(),
  findDuplicateOpen: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/audit.js", () => ({
  writeAuditLog: vi.fn(),
  actorDisplayName: () => "Ada",
}));
vi.mock("../notifications/events/reimbursement.js", () => ({
  notifyClaimSubmitted: vi.fn(),
  notifyClaimWithdrawn: vi.fn(),
}));
vi.mock("../../lib/storage/create-blob-storage.js", () => ({ getBlobStorage: vi.fn() }));
vi.mock("./reimbursement-claim-helpers.js", async () => {
  const actual = await vi.importActual<typeof import("./reimbursement-claim-helpers.js")>(
    "./reimbursement-claim-helpers.js",
  );
  return {
    ...actual,
    monthOtherTotal,
    findDuplicateOpen,
    loadClaimActors: vi.fn(async () => new Map()),
    appendEvent: vi.fn(),
  };
});

import meReimbursementRouter from "./me-reimbursement.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const handlerFor = (router: Router, method: "put" | "post", path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const callPut = async (body: Record<string, unknown>) => {
  const res = {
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
  };
  await handlerFor(
    meReimbursementRouter,
    "put",
    "/:id",
  )(
    {
      organizationId: "org-1",
      membershipId: "mem-1",
      user: { id: "user-1", firstName: "Ada", lastName: "Lovelace" },
      params: { id: "claim-1" },
      body,
    } as never,
    res as never,
  );
  return res;
};

beforeEach(() => {
  vi.clearAllMocks();
  monthOtherTotal.mockResolvedValue(0);
  findDuplicateOpen.mockResolvedValue(null);
  db.organization.findUnique.mockResolvedValue({ currency: "INR" });
  db.reimbursementClaimAttachment.count.mockResolvedValue(1);
  db.reimbursementCategory.findFirst.mockResolvedValue({
    id: "cat-1",
    entityId: "org-1",
    status: "active",
    policyLimit: 100,
    limitType: "per_claim",
    excessPolicy: "block",
    receiptRequired: false,
  });
  db.reimbursementClaim.findFirst.mockResolvedValue({
    id: "claim-1",
    status: "submitted",
    categoryId: "cat-1",
    expenseDate: new Date("2026-01-15T00:00:00.000Z"),
    amountClaimed: "100.00",
    description: "Taxi",
    title: "Taxi",
    currency: "INR",
    exceededLimit: false,
    receiptStorageKey: "receipts/one",
    attachments: [{ id: "file-1" }],
  });
});

describe("editing a submitted reimbursement", () => {
  it("rejects a raise above the policy limit without saving", async () => {
    const res = await callPut({ amountClaimed: 500 });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ success: false, code: "limit_exceeded" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects a duplicate of an open claim", async () => {
    findDuplicateOpen.mockResolvedValue({ id: "other" });
    const res = await callPut({ amountClaimed: 80 });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ success: false, code: "duplicate_claim" });
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("withdrawing a reimbursement claim", () => {
  const callWithdraw = async () => {
    const res = {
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
    };
    await handlerFor(
      meReimbursementRouter,
      "post",
      "/:id/withdraw",
    )(
      {
        organizationId: "org-1",
        membershipId: "mem-1",
        user: { id: "user-1", firstName: "Ada", lastName: "Lovelace" },
        params: { id: "claim-1" },
        body: {},
      } as never,
      res as never,
    );
    return res;
  };

  it.each(["draft", "approved", "rejected", "withdrawn"])(
    "rejects withdrawing a %s claim with 409",
    async (status) => {
      db.reimbursementClaim.findFirst.mockResolvedValueOnce({
        id: "claim-1",
        status,
        amountClaimed: "100.00",
      });
      const res = await callWithdraw();
      expect(res.statusCode).toBe(409);
      expect(res.body).toMatchObject({
        success: false,
        message: "Only submitted claims can be withdrawn.",
      });
      expect(db.$transaction).not.toHaveBeenCalled();
    },
  );
});

describe("Platform SuperAdmin reimbursement submission", () => {
  const callCreate = async (overrides: Record<string, unknown> = {}) => {
    const res = {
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
    };
    await handlerFor(
      meReimbursementRouter,
      "post",
      "/:id/submit",
    )(
      {
        organizationId: "org-1",
        membershipId: "mem-1",
        platformEntityAccessActive: true,
        user: { id: "user-1", firstName: "SA", lastName: "User", isPlatformSuperadmin: true },
        params: { id: "claim-1" },
        body: { submit: true },
        ...overrides,
      } as never,
      res as never,
    );
    return res;
  };

  beforeEach(() => {
    db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
    db.reimbursementClaim.findFirst.mockResolvedValue({
      id: "claim-1",
      status: "draft",
      categoryId: "cat-1",
      expenseDate: new Date("2026-01-15T00:00:00.000Z"),
      amountClaimed: "100.00",
      description: "Flight",
      title: "Flight",
      currency: "INR",
      exceededLimit: false,
      receiptStorageKey: "receipts/one",
      attachments: [{ id: "file-1" }],
    });
  });

  it("auto-approves Admin review stage (to approved, not ready_for_payout) for eligible Platform SuperAdmin", async () => {
    db.reimbursementClaim.update.mockImplementationOnce(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: "claim-1",
          ...data,
          createdAt: new Date("2026-01-15T00:00:00.000Z"),
          updatedAt: new Date("2026-01-15T00:00:00.000Z"),
          attachments: [],
          category: { id: "cat-1", name: "Travel", receiptRequired: false },
        }),
    );

    const res = await callCreate();
    expect(res.statusCode).toBe(200);
    expect(db.reimbursementClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "approved",
          amountApproved: 100,
          reviewerComment: "Auto-approved",
        }),
      }),
    );
  });

  it("submits as submitted (not approved) for ineligible Platform SuperAdmin", async () => {
    db.reimbursementClaim.update.mockImplementationOnce(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: "claim-1",
          ...data,
          createdAt: new Date("2026-01-15T00:00:00.000Z"),
          updatedAt: new Date("2026-01-15T00:00:00.000Z"),
          attachments: [],
          category: { id: "cat-1", name: "Travel", receiptRequired: false },
        }),
    );

    const res = await callCreate({ platformEntityAccessActive: false });
    expect(res.statusCode).toBe(200);
    expect(db.reimbursementClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "submitted",
        }),
      }),
    );
  });

  it("auto-approves Admin review stage (to approved) for sole active Entity Admin", async () => {
    db.membership.count.mockResolvedValueOnce(1);
    db.reimbursementClaim.update.mockImplementationOnce(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: "claim-1",
          ...data,
          createdAt: new Date("2026-01-15T00:00:00.000Z"),
          updatedAt: new Date("2026-01-15T00:00:00.000Z"),
          attachments: [],
          category: { id: "cat-1", name: "Travel", receiptRequired: false },
        }),
    );

    const res = await callCreate({
      membershipRole: "org_admin",
      platformEntityAccessActive: false,
      user: {
        id: "user-admin",
        email: "admin@example.com",
        firstName: "Sole",
        lastName: "Admin",
        isPlatformSuperadmin: false,
      } as never,
    });
    expect(res.statusCode).toBe(200);
    expect(db.reimbursementClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "approved",
          amountApproved: 100,
          reviewerComment: "Auto-approved",
        }),
      }),
    );
  });

  it("submits as submitted (not approved) for multi-admin Entity Admin", async () => {
    db.membership.count.mockResolvedValueOnce(2);
    db.reimbursementClaim.update.mockImplementationOnce(
      ({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: "claim-1",
          ...data,
          createdAt: new Date("2026-01-15T00:00:00.000Z"),
          updatedAt: new Date("2026-01-15T00:00:00.000Z"),
          attachments: [],
          category: { id: "cat-1", name: "Travel", receiptRequired: false },
        }),
    );

    const res = await callCreate({
      membershipRole: "org_admin",
      platformEntityAccessActive: false,
      user: {
        id: "user-admin",
        email: "admin@example.com",
        firstName: "Multi",
        lastName: "Admin",
        isPlatformSuperadmin: false,
      } as never,
    });
    expect(res.statusCode).toBe(200);
    expect(db.reimbursementClaim.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "submitted",
        }),
      }),
    );
  });
});
