import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, db } = vi.hoisted(() => {
  const tx = {
    $queryRawUnsafe: vi.fn(),
    payrollRun: { findUniqueOrThrow: vi.fn() },
    payrollPeriodLock: { findFirst: vi.fn() },
    payslip: { findMany: vi.fn(), findFirst: vi.fn() },
    salaryTemplate: { update: vi.fn() },
  };
  const db = {
    payrollRun: { findFirst: vi.fn(), findMany: vi.fn() },
    organization: { findUniqueOrThrow: vi.fn(), findUnique: vi.fn() },
    payslip: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn() },
    salaryComponent: { findMany: vi.fn() },
    salaryTemplate: { findFirst: vi.fn(), create: vi.fn() },
    user: { findMany: vi.fn() },
    auditLog: { create: vi.fn() },
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  };
  return { tx, db };
});

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: db }));

import mePayslipRouter from "./me-payslip.routes.js";
import payrollRunRouter from "./payroll-run.routes.js";
import salaryTemplateRouter from "./salary-template.routes.js";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

/** The route's own handler, past the auth, permission and module middleware. */
const handlerFor = (router: Router, method: "get" | "post" | "put", path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const call = async (
  router: Router,
  method: "get" | "post" | "put",
  path: string,
  req: Record<string, unknown>,
) => {
  const res = {
    statusCode: 200,
    body: null as unknown,
    headers: {} as Record<string, string>,
    setHeader(name: string, value: string) {
      this.headers[name] = value;
    },
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
    send(payload: unknown) {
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

describe("payroll adjustment components", () => {
  it("lists only active earnings and deductions for the authenticated entity", async () => {
    db.salaryComponent.findMany.mockResolvedValue([
      { name: "Performance bonus", componentType: "earning", defaultAmount: 100 },
      { name: "Advance recovery", componentType: "deduction" },
    ]);
    const res = await call(payrollRunRouter, "get", "/adjustment-components", {
      query: { entityId: "another-entity" },
    });

    expect(db.salaryComponent.findMany).toHaveBeenCalledWith({
      where: {
        entityId: "o1",
        status: "active",
        componentType: { in: ["earning", "deduction"] },
      },
      select: { name: true, componentType: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    expect(res.body).toEqual({
      success: true,
      data: [
        { name: "Performance bonus", componentType: "earning" },
        { name: "Advance recovery", componentType: "deduction" },
      ],
    });
  });
});

describe("salary template document titles", () => {
  const template = {
    id: "template-1",
    name: "Consultant monthly",
    documentTitle: "Consulting Remittance",
    entityId: "o1",
    currency: "USD",
    status: "active",
    version: 3,
    lines: [],
    createdAt: new Date("2026-10-01"),
    updatedAt: new Date("2026-10-01"),
  };

  it("saves an independent title on the authenticated entity's template", async () => {
    db.organization.findUnique.mockResolvedValue({ currency: "USD" });
    db.salaryTemplate.findFirst.mockResolvedValue(null);
    db.salaryTemplate.create.mockResolvedValue({ ...template, status: "draft" });
    const res = await call(salaryTemplateRouter, "post", "/", {
      body: { name: template.name, documentTitle: "  Consulting Remittance  ", entityId: "o2" },
    });
    expect(res.statusCode).toBe(201);
    expect(db.salaryTemplate.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          entityId: "o1",
          name: template.name,
          documentTitle: "Consulting Remittance",
        }),
      }),
    );
    expect(res.body).toMatchObject({
      data: { name: template.name, documentTitle: template.documentTitle },
    });
  });

  it("clears the title without changing an active template's salary version", async () => {
    db.salaryTemplate.findFirst.mockResolvedValueOnce(template).mockResolvedValueOnce(null);
    tx.salaryTemplate.update.mockResolvedValue({ ...template, documentTitle: null });
    const res = await call(salaryTemplateRouter, "put", "/:id", {
      params: { id: template.id },
      body: { name: template.name, documentTitle: " " },
    });
    expect(res.statusCode).toBe(200);
    expect(db.salaryTemplate.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: template.id, entityId: "o1" },
      }),
    );
    expect(tx.salaryTemplate.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ documentTitle: null, version: template.version }),
      }),
    );
  });

  it.each(["a".repeat(81), "Multiple\nLines"])(
    "rejects an invalid title",
    async (documentTitle) => {
      const res = await call(salaryTemplateRouter, "post", "/", {
        body: { name: template.name, documentTitle },
      });
      expect(res.statusCode).toBe(400);
      expect(db.salaryTemplate.create).not.toHaveBeenCalled();
    },
  );
});

describe("employee payslips", () => {
  it.each([
    {
      employmentType: "Full-time",
      entityName: "Northwind Studio",
      title: "Salary Statement",
      snapshotTitle: "Salary Statement",
      kind: "payslip",
    },
    {
      employmentType: "Independent Contractor",
      entityName: "Harbour Labs",
      title: "Contractor Remittance",
      snapshotTitle: "Contractor Remittance",
      kind: "payment_advice",
    },
    {
      employmentType: "Contractor",
      entityName: "Harbour Labs",
      title: "Payment Advice",
      snapshotTitle: null,
      kind: "payment_advice",
    },
  ])(
    "returns and downloads $title with the payroll entity and its data",
    async ({ employmentType, entityName, title, snapshotTitle, kind }) => {
      const date = new Date("2026-11-01T00:00:00Z");
      db.payslip.findFirst.mockResolvedValue({
        id: "doc-1",
        entityId: "o1",
        publishedByUserId: "u2",
        status: "published",
        documentTitle: snapshotTitle,
        currency: "USD",
        employee: {
          name: "Avery Stone",
          employeeNumber: "PAY-53",
          employmentType,
          frozen: {
            company: {
              name: "Historical Legal Name",
              addressLines: ["Historic Lane"],
              taxId: null,
            },
            identity: { bankName: "Harbour Bank", bankAccountNumber: "XXXX9876" },
          },
        },
        entity: {
          name: entityName,
          legalName: "Current Legal Name",
          logoUrl: null,
        },
        run: { periodYear: 2026, periodMonth: 11, periodStart: date, periodEnd: date },
        membership: { profile: { bankAccountNumber: "1234569876" } },
        items: [],
        adjustments: [],
        daysInPeriod: 30,
        paidDays: 30,
        employedDays: 30,
        netPay: 2100,
        grossEarnings: 2100,
      });
      db.user.findMany.mockResolvedValue([
        {
          id: "u2",
          firstName: "Mora",
          lastName: "Cruz",
          memberships: [{ designation: { name: "Payroll Lead" } }],
        },
      ]);
      const req = { params: { id: "doc-1" }, query: {} };
      const detail = await call(mePayslipRouter, "get", "/:id", req);
      expect(detail.body).toMatchObject({
        data: {
          documentKind: kind,
          documentTitle: title,
          company: { entityName, name: "Historical Legal Name" },
          authorizedBy: { name: "Mora Cruz", designation: "Payroll Lead" },
          identity: { bankAccount: "XXXX9876" },
          netPay: 2100,
        },
      });

      const pdf = await call(mePayslipRouter, "get", "/:id/pdf", req);
      expect(pdf.headers["Content-Type"]).toBe("application/pdf");
      expect(pdf.headers["Content-Disposition"]).toContain(title.replaceAll(" ", "_"));
      expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
    },
  );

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
