import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, getObject } = vi.hoisted(() => ({
  db: {
    importedPayslip: { findMany: vi.fn(), findFirst: vi.fn() },
    membership: { findFirst: vi.fn() },
  },
  getObject: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/storage/create-blob-storage.js", () => ({
  getBlobStorage: () => ({ getObject }),
}));

import mePayslipRouter from "./me-payslip.routes.js";
import payrollEmployeeRouter from "./payroll-employee.routes.js";

type Method = "get";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

const handlerFor = (router: Router, method: Method, path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const call = async (router: Router, path: string, req: Record<string, unknown>) => {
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
    "get",
    path,
  )(
    {
      organizationId: "o1",
      membershipId: "m1",
      user: { id: "u1" },
      params: {},
      query: {},
      ...req,
    } as never,
    res as never,
  );
  return res;
};

const slip = {
  id: "ip1",
  organizationId: "o1",
  membershipId: "m1",
  periodYear: 2026,
  periodMonth: 8,
  source: "razorpay",
  fileName: "Amitosh Kumar-SSA-Aug 2026-Payslip.pdf",
  mimeType: "application/pdf",
  fileSize: 1200,
  storageKey: "file.pdf",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("imported payslips", () => {
  it("lists only the caller's imported payslips in their organization", async () => {
    db.importedPayslip.findMany.mockResolvedValue([slip]);
    const res = await call(mePayslipRouter, "/imported", {});
    expect(db.importedPayslip.findMany).toHaveBeenCalledWith({
      where: { organizationId: "o1", membershipId: "m1" },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
    });
    expect(res.body).toMatchObject({
      success: true,
      data: {
        payslips: [{ id: "ip1", period: { year: 2026, month: 8, label: "August 2026" } }],
      },
    });
  });

  it("does not return another employee's imported payslip file", async () => {
    db.importedPayslip.findFirst.mockResolvedValue(null);
    const res = await call(mePayslipRouter, "/imported/:id/pdf", { params: { id: "other" } });
    expect(res.statusCode).toBe(404);
    expect(db.importedPayslip.findFirst).toHaveBeenCalledWith({
      where: { id: "other", organizationId: "o1", membershipId: "m1" },
    });
    expect(getObject).not.toHaveBeenCalled();
  });

  it("downloads the caller's imported payslip PDF", async () => {
    db.importedPayslip.findFirst.mockResolvedValue(slip);
    getObject.mockResolvedValue(Buffer.from("%PDF-1.4"));
    const res = await call(mePayslipRouter, "/imported/:id/pdf", { params: { id: "ip1" } });
    expect(getObject).toHaveBeenCalledWith("orgs/o1/imported-payslips/m1/file.pdf");
    expect(res.headers["Content-Type"]).toBe("application/pdf");
    expect(res.headers["Content-Disposition"]).toContain("Payslip");
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("lists imported payslips for an employee in the same organization", async () => {
    db.membership.findFirst.mockResolvedValue({ id: "m2" });
    db.importedPayslip.findMany.mockResolvedValue([{ ...slip, membershipId: "m2" }]);
    const res = await call(payrollEmployeeRouter, "/:membershipId/imported-payslips", {
      params: { membershipId: "m2" },
    });
    expect(db.membership.findFirst).toHaveBeenCalledWith({
      where: { id: "m2", organizationId: "o1" },
      select: { id: true },
    });
    expect(db.importedPayslip.findMany).toHaveBeenCalledWith({
      where: { organizationId: "o1", membershipId: "m2" },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
    });
    expect(res.statusCode).toBe(200);
  });

  it("returns 404 when the employee is not in the organization", async () => {
    db.membership.findFirst.mockResolvedValue(null);
    const res = await call(payrollEmployeeRouter, "/:membershipId/imported-payslips", {
      params: { membershipId: "missing" },
    });
    expect(res.statusCode).toBe(404);
    expect(db.importedPayslip.findMany).not.toHaveBeenCalled();
  });
});
