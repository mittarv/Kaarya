import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: {
    reimbursementClaim: { findFirst: vi.fn(), update: vi.fn() },
    reimbursementSettings: { findUnique: vi.fn().mockResolvedValue(null) },
    membership: { count: vi.fn() },
    $transaction: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/audit.js", () => ({
  actorDisplayName: () => "Test Actor",
  writeAuditLog: vi.fn(),
}));
vi.mock("../../lib/employee-access.js", () => ({
  ensureMemberAccessible: vi.fn().mockResolvedValue(true),
  directoryScopeFilter: vi.fn(),
  loadDirectoryViewer: vi.fn(),
  memberInDirectoryScope: vi.fn(),
  resolvePermissionScope: vi.fn(),
}));
vi.mock("../notifications/events/reimbursement.js", () => ({
  notifyClaimProgress: vi.fn(),
}));
vi.mock("./reimbursement-claim-helpers.js", async () => {
  const actual = await vi.importActual<typeof import("./reimbursement-claim-helpers.js")>(
    "./reimbursement-claim-helpers.js",
  );
  return {
    ...actual,
    appendEvent: vi.fn(),
    loadClaimActors: vi.fn(async () => new Map()),
  };
});

import reimbursementClaimRouter from "./reimbursement-claim.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const handlerFor = (router: Router, method: "post", path: string) => {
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

const baseClaim = {
  id: "claim-1",
  entityId: "org-1",
  membershipId: "mem-admin",
  status: "submitted",
  amountClaimed: "100.00",
  amountApproved: "100.00",
  reviewerComment: null,
  categoryId: "cat-1",
  title: "Travel",
  expenseDate: new Date("2026-01-15T00:00:00Z"),
  description: "Taxi",
  currency: "INR",
  exceededLimit: false,
  receiptStorageKey: null,
  attachments: [],
  category: { id: "cat-1", name: "Travel", receiptRequired: false },
  createdAt: new Date("2026-01-15T00:00:00Z"),
  updatedAt: new Date("2026-01-15T00:00:00Z"),
  membership: {
    id: "mem-admin",
    userId: "u-admin",
    employeeNumber: "EMP-1",
    departmentId: null,
    reportsToMembershipId: null,
    user: { firstName: "Admin", lastName: "One", email: "admin@example.com" },
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(db));
  db.reimbursementClaim.findFirst.mockResolvedValue({ ...baseClaim });
  db.reimbursementClaim.update.mockImplementation(
    ({ data }: { data: Record<string, unknown> }) => Promise.resolve({ ...baseClaim, ...data }),
  );
});

describe("reimbursement claim review and finance-approve self-approval rules", () => {
  it("allows sole Entity Admin at Admin review stage but blocks claimant self-finance-approval", async () => {
    db.membership.count.mockResolvedValue(1);

    const reviewRes = makeRes();
    await handlerFor(
      reimbursementClaimRouter,
      "post",
      "/:id/review",
    )(
      {
        params: { id: "claim-1" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["reimbursement.claims.review"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: { action: "approve" },
      } as never,
      reviewRes as never,
    );
    expect(reviewRes.statusCode).toBe(200);

    db.reimbursementClaim.findFirst.mockResolvedValueOnce({ ...baseClaim, status: "approved" });
    const selfFinanceRes = makeRes();
    await handlerFor(
      reimbursementClaimRouter,
      "post",
      "/:id/finance-approve",
    )(
      {
        params: { id: "claim-1" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["reimbursement.claims.finance_approve"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: {},
      } as never,
      selfFinanceRes as never,
    );
    expect(selfFinanceRes.statusCode).toBe(403);

    db.reimbursementClaim.findFirst.mockResolvedValueOnce({ ...baseClaim, status: "approved" });
    const otherFinanceRes = makeRes();
    await handlerFor(
      reimbursementClaimRouter,
      "post",
      "/:id/finance-approve",
    )(
      {
        params: { id: "claim-1" },
        organizationId: "org-1",
        membershipId: "mem-fin",
        membershipRole: "finance",
        platformEntityAccessActive: false,
        permissions: ["reimbursement.claims.finance_approve"],
        user: { id: "u-fin", isPlatformSuperadmin: false },
        body: {},
      } as never,
      otherFinanceRes as never,
    );
    expect(otherFinanceRes.statusCode).toBe(200);
  });

  it("blocks multi-admin Entity Admin from self-deciding at review and finance-approve stages", async () => {
    db.membership.count.mockResolvedValue(2);

    const reviewRes = makeRes();
    await handlerFor(
      reimbursementClaimRouter,
      "post",
      "/:id/review",
    )(
      {
        params: { id: "claim-1" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["reimbursement.claims.review"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: { action: "approve" },
      } as never,
      reviewRes as never,
    );
    expect(reviewRes.statusCode).toBe(403);

    db.reimbursementClaim.findFirst.mockResolvedValueOnce({ ...baseClaim, status: "approved" });
    const financeRes = makeRes();
    await handlerFor(
      reimbursementClaimRouter,
      "post",
      "/:id/finance-approve",
    )(
      {
        params: { id: "claim-1" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: false,
        permissions: ["reimbursement.claims.finance_approve"],
        user: { id: "u-admin", isPlatformSuperadmin: false },
        body: {},
      } as never,
      financeRes as never,
    );
    expect(financeRes.statusCode).toBe(403);
    expect(db.reimbursementClaim.update).not.toHaveBeenCalled();
  });

  it("blocks Platform SuperAdmin from finance-approving their own claim", async () => {
    db.reimbursementClaim.findFirst.mockResolvedValueOnce({ ...baseClaim, status: "approved" });
    const financeRes = makeRes();
    await handlerFor(
      reimbursementClaimRouter,
      "post",
      "/:id/finance-approve",
    )(
      {
        params: { id: "claim-1" },
        organizationId: "org-1",
        membershipId: "mem-admin",
        membershipRole: "org_admin",
        platformEntityAccessActive: true,
        permissions: ["reimbursement.claims.finance_approve"],
        user: { id: "u-admin", isPlatformSuperadmin: true },
        body: {},
      } as never,
      financeRes as never,
    );
    expect(financeRes.statusCode).toBe(403);
    expect(db.reimbursementClaim.update).not.toHaveBeenCalled();
  });

  it("allows eligible Platform SuperAdmin to review another user's claim", async () => {
    const reviewRes = makeRes();
    await handlerFor(
      reimbursementClaimRouter,
      "post",
      "/:id/review",
    )(
      {
        params: { id: "claim-1" },
        organizationId: "org-1",
        membershipId: "mem-sa",
        membershipRole: "org_admin",
        platformEntityAccessActive: true,
        permissions: ["reimbursement.claims.review"],
        user: { id: "u-sa", isPlatformSuperadmin: true },
        body: { action: "approve" },
      } as never,
      reviewRes as never,
    );
    expect(reviewRes.statusCode).toBe(200);
  });
});
