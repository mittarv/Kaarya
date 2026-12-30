import { Readable, Writable } from "node:stream";
import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, openObject, putObject } = vi.hoisted(() => ({
  db: {
    importedPayslip: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      create: vi.fn(),
    },
    payslip: { findMany: vi.fn() },
    membership: { findFirst: vi.fn(), findMany: vi.fn() },
    employeeMove: { findMany: vi.fn() },
  },
  openObject: vi.fn(),
  putObject: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: db }));
vi.mock("../../lib/storage/create-blob-storage.js", async (original) => ({
  ...(await original<object>()),
  getBlobStorage: () => ({ openObject, putObject, deleteObject: vi.fn() }),
  openStoredUpload: openObject,
}));
vi.mock("../../lib/audit.js", () => ({
  writeAuditLog: vi.fn(),
  actorDisplayName: () => "Finance",
}));

import importedPayslipAdminRouter from "./imported-payslip-admin.routes.js";
import mePayslipRouter from "./me-payslip.routes.js";
import payrollEmployeeRouter from "./payroll-employee.routes.js";

type Method = "get" | "post";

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

const call = async (
  router: Router,
  path: string,
  req: Record<string, unknown>,
  method: Method = "get",
) => {
  const chunks: Buffer[] = [];
  const file = new Writable({
    write(chunk, _encoding, done) {
      chunks.push(chunk as Buffer);
      done();
    },
  });
  const res = Object.assign(file, {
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
    sent: () => Buffer.concat(chunks).toString(),
  });
  await handlerFor(
    router,
    method,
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
  updatedAt: new Date("2026-12-20T10:00:00Z"),
};

const payrollSlip = (id: string, periodMonth: number) => ({
  id,
  membershipId: "m1",
  status: "published",
  run: { periodYear: 2026, periodMonth },
});

beforeEach(() => {
  vi.clearAllMocks();
  db.membership.findMany.mockResolvedValue([]);
  db.employeeMove.findMany.mockResolvedValue([]);
});

describe("imported payslips", () => {
  it("lists payroll and uploaded payslips together, with the upload winning its month", async () => {
    db.importedPayslip.findMany.mockResolvedValue([slip]);
    db.payslip.findMany.mockResolvedValue([payrollSlip("p9", 9), payrollSlip("p8", 8)]);
    const res = await call(mePayslipRouter, "/", {});
    expect(db.importedPayslip.findMany).toHaveBeenCalledWith({
      where: { organizationId: "o1", membershipId: "m1" },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
    });
    const { payslips } = (res.body as { data: { payslips: unknown[] } }).data;
    expect(payslips).toHaveLength(2);
    expect(payslips).toMatchObject([
      { id: "p9", imported: false },
      { id: "ip1", imported: true, publishedAt: "2026-12-20T10:00:00.000Z" },
    ]);
  });

  it("does not return another employee's imported payslip file", async () => {
    db.importedPayslip.findFirst.mockResolvedValue(null);
    const res = await call(mePayslipRouter, "/imported/:id/pdf", { params: { id: "other" } });
    expect(res.statusCode).toBe(404);
    expect(db.importedPayslip.findFirst).toHaveBeenCalledWith({
      where: { id: "other", organizationId: "o1", membershipId: "m1" },
    });
    expect(openObject).not.toHaveBeenCalled();
  });

  it("downloads the caller's imported payslip PDF", async () => {
    db.importedPayslip.findFirst.mockResolvedValue(slip);
    openObject.mockResolvedValue({ stream: Readable.from([Buffer.from("%PDF-1.4")]), size: 8 });
    const res = await call(mePayslipRouter, "/imported/:id/pdf", { params: { id: "ip1" } });
    expect(openObject).toHaveBeenCalledWith("orgs/o1/imported-payslips/m1/file.pdf");
    expect(res.headers["Content-Type"]).toBe("application/pdf");
    expect(res.headers["Content-Disposition"]).toContain("Payslip");
    expect(res.headers["Content-Length"]).toBe("8");
    expect(res.sent()).toBe("%PDF-1.4");
  });

  it("adds uploaded payslips to the admin's list for an employee in the organization", async () => {
    db.payslip.findMany.mockResolvedValue([]);
    db.importedPayslip.findMany.mockResolvedValue([{ ...slip, membershipId: "m2" }]);
    const res = await call(payrollEmployeeRouter, "/:membershipId/payslips", {
      params: { membershipId: "m2" },
    });
    expect(db.importedPayslip.findMany).toHaveBeenCalledWith({
      where: { organizationId: "o1", membershipId: "m2" },
      orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
    });
    expect(res.body).toMatchObject({
      data: { years: [2026], payslips: [{ id: "ip1", imported: true }] },
    });
  });
});

describe("payslips from an earlier entity", () => {
  it("reads uploads up to the move, labels them, and only replaces within one entity", async () => {
    db.membership.findMany.mockResolvedValue([{ id: "m1", userId: "u1", organizationId: "o1" }]);
    db.employeeMove.findMany.mockResolvedValue([
      {
        fromMembershipId: "m0",
        fromOrganizationId: "o0",
        toMembershipId: "m1",
        effectiveOn: new Date("2026-09-01T00:00:00Z"),
        fromOrganization: { name: "Old Entity" },
      },
    ]);
    db.importedPayslip.findMany.mockResolvedValue([
      { ...slip, organizationId: "o0", membershipId: "m0" },
    ]);
    db.payslip.findMany.mockResolvedValue([payrollSlip("p8", 8)]);
    const res = await call(mePayslipRouter, "/", {});
    expect(db.importedPayslip.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          OR: [
            { organizationId: "o1", membershipId: "m1" },
            {
              organizationId: "o0",
              membershipId: "m0",
              OR: [{ periodYear: { lt: 2026 } }, { periodYear: 2026, periodMonth: { lte: 8 } }],
            },
          ],
        },
      }),
    );
    expect(res.body).toMatchObject({
      data: { payslips: [{ id: "p8" }, { id: "ip1", fromEntity: "Old Entity" }] },
    });
  });
});

describe("uploading payslips", () => {
  const buffer = Buffer.from("%PDF-1.4");
  const member = {
    id: "m1",
    employeeNumber: "DEMO-01",
    user: { firstName: "Asha", lastName: "Rao" },
  };
  const post = (path: string, fileNames: string[], fields: Record<string, string> = {}) =>
    call(
      importedPayslipAdminRouter,
      path,
      {
        importedPayslipUpload: {
          fields: { membershipId: "m1", periodYear: "2026", periodMonth: "8", ...fields },
          files: fileNames.map((fileName) => ({ fileName, buffer })),
        },
      },
      "post",
    );

  beforeEach(() => {
    db.membership.findFirst.mockResolvedValue(member);
    db.membership.findMany.mockResolvedValue([member]);
    db.importedPayslip.findMany.mockResolvedValue([]);
    db.importedPayslip.findUnique.mockResolvedValue(null);
    db.importedPayslip.create.mockResolvedValue(slip);
    db.payslip.findMany.mockResolvedValue([]);
  });

  it("asks before replacing an uploaded or a payroll payslip", async () => {
    db.importedPayslip.findMany.mockResolvedValueOnce([slip]);
    expect((await post("/", ["a.pdf"])).statusCode).toBe(409);
    db.payslip.findMany.mockResolvedValueOnce([payrollSlip("p8", 8)]);
    expect((await post("/", ["a.pdf"])).statusCode).toBe(409);
    expect(putObject).not.toHaveBeenCalled();

    db.payslip.findMany.mockResolvedValueOnce([payrollSlip("p8", 8)]);
    expect((await post("/", ["a.pdf"], { replace: "1" })).statusCode).toBe(200);
    expect(putObject).toHaveBeenCalledTimes(1);
  });

  it("uploads new months in bulk and holds back existing ones until confirmed", async () => {
    const august = "Asha-DEMO-01-Aug 2026-Payslip.pdf";
    const september = "Asha-DEMO-01-Sep 2026-Payslip.pdf";
    db.importedPayslip.findMany.mockResolvedValue([slip]);
    const first = await post("/bulk", [august, september, "Asha-NOPE-Sep 2026-Payslip.pdf"]);
    expect(first.body).toMatchObject({
      data: { results: [{ status: "exists" }, { status: "uploaded" }, { status: "unmatched" }] },
    });
    expect(putObject).toHaveBeenCalledTimes(1);

    const second = await post("/bulk", [august, september], {
      replace: JSON.stringify([august]),
    });
    expect(second.body).toMatchObject({
      data: { results: [{ fileName: august, status: "replaced" }] },
    });
    expect(putObject).toHaveBeenCalledTimes(2);
  });

  it("does not give a payslip to someone whose code only matches the end of another", async () => {
    db.membership.findMany.mockResolvedValue([
      { id: "m9", employeeNumber: "1", user: { firstName: "Ravi", lastName: "" } },
    ]);
    const res = await post("/bulk", ["Asha Rao-ABC-1-Aug 2026-Payslip.pdf"]);
    expect(res.body).toMatchObject({ data: { results: [{ status: "unmatched" }] } });
    expect(putObject).not.toHaveBeenCalled();
  });
});
