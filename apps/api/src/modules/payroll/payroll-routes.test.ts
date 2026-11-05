import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, db } = vi.hoisted(() => {
  const tx = {
    $queryRawUnsafe: vi.fn(),
    payrollRun: { findUniqueOrThrow: vi.fn() },
    payrollPeriodLock: { findFirst: vi.fn() },
    payslip: { findMany: vi.fn(), findFirst: vi.fn() },
  };
  const db = {
    payrollRun: { findFirst: vi.fn(), findMany: vi.fn() },
    organization: { findUniqueOrThrow: vi.fn(), findUnique: vi.fn() },
    payslip: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  };
  return { tx, db };
});

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: db }));

import mePayslipRouter from "./me-payslip.routes.js";
import payrollRunRouter from "./payroll-run.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

/** The route's own handler, past the auth, permission and module middleware. */
const handlerFor = (router: Router, method: "get" | "post", path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const call = async (
  router: Router,
  method: "get" | "post",
  path: string,
  req: Record<string, unknown>,
) => {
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
    router,
    method,
    path,
  )(
    { organizationId: "o1", membershipId: "m1", user: { id: "u1" }, ...req } as never,
    res as never,
  );
  return res;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("employee payslips", () => {
  it("only reads the caller's own published payslip in their own entity", async () => {
    db.payslip.findFirst.mockResolvedValue(null);
    const res = await call(mePayslipRouter, "get", "/:id", { params: { id: "someone-elses" } });
    expect(res.statusCode).toBe(404);
    expect(db.payslip.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "someone-elses",
          membershipId: "m1",
          status: "published",
          entityId: "o1",
        },
      }),
    );
  });

  it("lists only the caller's published payslips", async () => {
    db.payslip.findMany.mockResolvedValue([]);
    await call(mePayslipRouter, "get", "/", { query: {} });
    expect(db.payslip.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { entityId: "o1", membershipId: "m1", status: "published" },
      }),
    );
  });

  it("rejects bulk download without year or from/to range", async () => {
    const res = await call(mePayslipRouter, "get", "/bulk-download", { query: {} });
    expect(res.statusCode).toBe(400);
  });

  it("rejects invalid date range format", async () => {
    const res = await call(mePayslipRouter, "get", "/bulk-download", {
      query: { from: "invalid", to: "2026-10" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 404 when no published payslips found for period", async () => {
    db.payslip.findMany.mockResolvedValue([]);
    const res = await call(mePayslipRouter, "get", "/bulk-download", {
      query: { year: "2026" },
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("payroll bulk download", () => {
  it("rejects custom range bulk download when from is after to", async () => {
    const res = await call(payrollRunRouter, "post", "/bulk-download", {
      body: { from: "2026-10", to: "2026-05" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("returns 404 when no payroll runs found in date range", async () => {
    db.payrollRun.findMany.mockResolvedValue([]);
    const res = await call(payrollRunRouter, "post", "/bulk-download", {
      body: { from: "2026-01", to: "2026-06" },
    });
    expect(res.statusCode).toBe(404);
  });

  it("rejects run bulk download when no finalized or published payslips match", async () => {
    db.payrollRun.findFirst.mockResolvedValue({ id: "run-1", entityId: "o1" });
    db.payslip.count.mockResolvedValue(0);
    const res = await call(payrollRunRouter, "post", "/:id/payslips/bulk-download", {
      params: { id: "run-1" },
      body: {},
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("closed payroll", () => {
  const closedRun = {
    id: "r1",
    entityId: "o1",
    periodYear: 2026,
    periodMonth: 8,
    currency: "INR",
    excluded: [],
    closedAt: new Date("2026-09-05T00:00:00Z"),
  };

  beforeEach(() => {
    db.payrollRun.findFirst.mockResolvedValue(closedRun);
    db.organization.findUniqueOrThrow.mockResolvedValue({ timezone: "Asia/Kolkata" });
    tx.payrollRun.findUniqueOrThrow.mockResolvedValue(closedRun);
  });

  it("refuses to restore a skipped payslip while the period stays locked", async () => {
    tx.payrollPeriodLock.findFirst.mockResolvedValue({ id: "lock-1" });
    const res = await call(payrollRunRouter, "post", "/:id/actions", {
      params: { id: "r1" },
      body: { action: "restore", payslipIds: ["p1"] },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ message: expect.stringContaining("August 2026 payroll") });
    expect(tx.payslip.findMany).not.toHaveBeenCalled();
  });

  it("refuses to recalculate or edit drafts while the period stays locked", async () => {
    tx.payrollPeriodLock.findFirst.mockResolvedValue({ id: "lock-1" });
    const recalc = await call(payrollRunRouter, "post", "/:id/recalculate", {
      params: { id: "r1" },
    });
    expect(recalc.statusCode).toBe(409);
    const adjust = await call(payrollRunRouter, "post", "/:id/payslips/:payslipId/adjustments", {
      params: { id: "r1", payslipId: "p1" },
      body: { kind: "earning", label: "Bonus", amount: 100 },
    });
    expect(adjust.statusCode).toBe(409);
    expect(tx.payslip.findFirst).not.toHaveBeenCalled();
  });

  it("opens up again once the period is unlocked", async () => {
    tx.payrollPeriodLock.findFirst.mockResolvedValue(null);
    tx.payslip.findMany.mockResolvedValue([]);
    const res = await call(payrollRunRouter, "post", "/:id/actions", {
      params: { id: "r1" },
      body: { action: "restore", payslipIds: ["p1"] },
    });
    // Past the lock check, the payslip lookup runs and finds nothing to restore.
    expect(tx.payslip.findMany).toHaveBeenCalled();
    expect(res.statusCode).toBe(404);
  });
});
