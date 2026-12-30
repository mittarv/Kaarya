import type { Request, Response, Router } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { tx, db } = vi.hoisted(() => {
  const tx = {
    $queryRawUnsafe: vi.fn(),
    payrollRun: { findUniqueOrThrow: vi.fn() },
    payrollPeriodLock: { findFirst: vi.fn() },
    payslip: {
      findMany: vi.fn(),
      findFirst: vi.fn(),
      findUniqueOrThrow: vi.fn(),
      updateMany: vi.fn(),
      update: vi.fn(),
    },
    payslipItem: { findMany: vi.fn() },
    payslipAdjustment: {
      create: vi.fn(),
      count: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    payrollRecurringAdjustment: { create: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    salaryComponent: { findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn() },
    salaryTemplateLine: { count: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    employeeCompensation: {
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
      count: vi.fn(),
    },
    employeeCompensationLine: { count: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn() },
    salaryTemplate: { update: vi.fn(), findFirst: vi.fn(), delete: vi.fn() },
    auditLog: { create: vi.fn() },
    employeeTds: { findMany: vi.fn().mockResolvedValue([]), create: vi.fn() },
    $queryRaw: vi.fn(),
  };
  const db = {
    payrollRun: { findFirst: vi.fn(), findFirstOrThrow: vi.fn(), findMany: vi.fn() },
    organization: { findUniqueOrThrow: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
    payslip: { findFirst: vi.fn(), findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
    importedPayslip: { findMany: vi.fn(async () => []) },
    salaryComponent: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    salaryTemplateLine: { findMany: vi.fn() },
    membership: { findFirst: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    employeeMove: { findMany: vi.fn().mockResolvedValue([]) },
    employeeCompensation: { findFirst: vi.fn(), findMany: vi.fn() },
    payslipItem: { findMany: vi.fn().mockResolvedValue([]) },
    salaryTemplate: { findFirst: vi.fn(), create: vi.fn() },
    user: { findMany: vi.fn() },
    auditLog: { create: vi.fn() },
    employeeTds: { findMany: vi.fn().mockResolvedValue([]) },
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
  };
  return { tx, db };
});

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: db }));

import mePayslipRouter from "./me-payslip.routes.js";
import compensationRouter from "./employee-compensation.routes.js";
import payrollEmployeeRouter from "./payroll-employee.routes.js";
import payrollRunRouter from "./payroll-run.routes.js";
import * as payrollService from "./payroll-run.service.js";
import * as staleDrafts from "./stale-drafts.js";
import * as employeeAccess from "../../lib/employee-access.js";
import { HttpError } from "../../lib/http.js";
import salaryComponentRouter from "./salary-component.routes.js";
import salaryTemplateRouter from "./salary-template.routes.js";
import { DEFAULT_PROFESSIONAL_TAX_SLABS } from "./professional-tax.js";
import { currentTaxYear } from "./salary-tds.js";

type Method = "get" | "post" | "put" | "patch" | "delete";

type Layer = {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response) => unknown }>;
  };
};

/** The route's own handler, past the auth, permission and module middleware. */
const handlerFor = (router: Router, method: Method, path: string) => {
  const layer = (router.stack as Layer[]).find(
    (row) => row.route?.path === path && row.route.methods[method],
  );
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const call = async (router: Router, method: Method, path: string, req: Record<string, unknown>) => {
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
afterEach(() => {
  vi.restoreAllMocks();
});

describe("anniversary alert months", () => {
  it("reads the saved months, defaulting to 12", async () => {
    db.organization.findUniqueOrThrow.mockResolvedValue({ anniversaryAlertMonths: null });
    const res = await call(payrollRunRouter, "get", "/anniversary-alerts", {});
    expect(db.organization.findUniqueOrThrow).toHaveBeenCalledWith({
      where: { id: "o1" },
      select: { anniversaryAlertMonths: true },
    });
    expect(res.body).toEqual({ success: true, data: { months: [12] } });
  });

  it("saves the months for the signed-in organization", async () => {
    db.organization.update.mockResolvedValue({});
    const res = await call(payrollRunRouter, "put", "/anniversary-alerts", {
      body: { months: [24, 12, 14, 12] },
    });
    expect(db.organization.update).toHaveBeenCalledWith({
      where: { id: "o1" },
      data: { anniversaryAlertMonths: [12, 14, 24] },
    });
    expect(res.body).toEqual({ success: true, data: { months: [12, 14, 24] } });
  });

  it("refuses months that are not whole numbers from 1 to 600", async () => {
    const res = await call(payrollRunRouter, "put", "/anniversary-alerts", {
      body: { months: [0, 12] },
    });
    expect(res.statusCode).toBe(400);
    expect(db.organization.update).not.toHaveBeenCalled();
  });
});

describe("payroll adjustment components", () => {
  it("lists only active earnings and deductions for the authenticated entity", async () => {
    db.salaryComponent.findMany.mockResolvedValue([
      { name: "Performance bonus", componentType: "earning", defaultAmount: 100 },
      { name: "Advance recovery", componentType: "deduction" },
      { name: "PF (Employee's Contribution)", componentType: "deduction" },
    ]);
    const res = await call(payrollRunRouter, "get", "/adjustment-components", {
      query: { entityId: "another-entity" },
    });

    expect(db.salaryComponent.findMany).toHaveBeenCalledWith({
      where: {
        entityId: "o1",
        status: "active",
        deletedAt: null,
        componentType: { in: ["earning", "deduction"] },
      },
      select: { name: true, componentType: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    expect(res.body).toEqual({
      success: true,
      data: [
        { name: "Performance bonus", componentType: "earning", employeePf: false },
        { name: "Advance recovery", componentType: "deduction", employeePf: false },
        { name: "PF (Employee's Contribution)", componentType: "deduction", employeePf: true },
      ],
    });
  });

  it("rejects a draft adjustment when the recalculation finds duplicate employee PF", async () => {
    const run = { id: "r1", entityId: "o1", periodYear: 2026, periodMonth: 8, closedAt: null };
    db.payrollRun.findFirst.mockResolvedValue(run);
    tx.payrollRun.findUniqueOrThrow.mockResolvedValue(run);
    tx.payrollPeriodLock.findFirst.mockResolvedValue(null);
    tx.payslip.findFirst.mockResolvedValue({ id: "p1", membershipId: "m1", status: "draft" });
    tx.payslipAdjustment.count.mockResolvedValue(0);
    tx.payslipAdjustment.create.mockResolvedValue({ id: "new-pf" });
    const recalculate = vi
      .spyOn(payrollService, "calculateRun")
      .mockRejectedValueOnce(
        new HttpError(409, "Payroll already deducts employee PF for this payslip."),
      );

    const res = await call(payrollRunRouter, "post", "/:id/payslips/:payslipId/adjustments", {
      params: { id: "r1", payslipId: "p1" },
      body: { kind: "deduction", label: "Employee PF", amount: 939 },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({
      message: expect.stringContaining("already deducts employee PF"),
    });
    expect(recalculate).toHaveBeenCalledWith(tx, run, {
      actorUserId: "u1",
      membershipIds: ["m1"],
      checkAdjustmentId: "new-pf",
    });
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("blocks publishing a legacy duplicate and leaves the finalized payslip untouched", async () => {
    tx.payslip.findMany.mockResolvedValue([{ id: "s1", membershipId: "m1", status: "finalized" }]);
    tx.payslipItem.findMany.mockResolvedValue([
      { payslipId: "s1", source: "structure", label: "Employee PF Contribution" },
      { payslipId: "s1", source: "adjustment", label: "PF (Employee Contribution)" },
    ]);
    await expect(
      payrollService.applyPayslipAction(tx as never, { id: "run" } as never, {
        action: "publish",
        payslipIds: ["s1"],
        actorUserId: "u1",
      }),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("duplicate employee PF"),
    });
    expect(tx.payslip.updateMany).not.toHaveBeenCalled();
  });

  it("keeps an already published slip immutable", async () => {
    tx.payslip.findMany.mockResolvedValue([{ id: "s1", membershipId: "m1", status: "published" }]);
    await expect(
      payrollService.applyPayslipAction(tx as never, { id: "run" } as never, {
        action: "reopen",
        payslipIds: ["s1"],
        actorUserId: "u1",
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(tx.payslip.updateMany).not.toHaveBeenCalled();
    expect(tx.payslipItem.findMany).not.toHaveBeenCalled();
  });
});

describe("deleting salary components", () => {
  const now = new Date("2026-11-01");
  const component = {
    id: "component",
    name: "Lunch Allowance",
    code: "LUNCH",
    status: "active",
    createdAt: now,
    updatedAt: now,
  };
  beforeEach(() => {
    tx.salaryComponent.findFirst.mockResolvedValue(component);
    tx.salaryComponent.findMany.mockReset().mockResolvedValue([]);
    tx.salaryComponent.update.mockImplementation(({ data }) => ({ ...component, ...data }));
    tx.salaryTemplateLine.findMany.mockReset().mockResolvedValue([]);
    tx.employeeCompensationLine.findMany.mockReset().mockResolvedValue([]);
    tx.payslipItem.findMany.mockReset().mockResolvedValue([]);
  });

  it("refuses while a draft payroll run still pays it, so recalculating cannot drop it", async () => {
    tx.payslipItem.findMany.mockResolvedValue([
      { payslip: { run: { id: "r1", periodYear: 2026, periodMonth: 11 } } },
      { payslip: { run: { id: "r1", periodYear: 2026, periodMonth: 11 } } },
    ]);
    const res = await call(salaryComponentRouter, "delete", "/:id", {
      params: { id: "component" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({
      code: "component_in_use",
      data: { runs: [{ id: "r1", periodYear: 2026, periodMonth: 11 }] },
    });
    expect(tx.payslipItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { componentId: "component", payslip: { entityId: "o1", status: "draft" } },
      }),
    );
    expect(tx.salaryComponent.update).not.toHaveBeenCalled();
  });

  it("soft deletes an unused component and frees its name", async () => {
    const res = await call(salaryComponentRouter, "delete", "/:id", {
      params: { id: "component" },
      body: { entityId: "another-entity" },
    });
    expect(res.body).toMatchObject({ success: true });
    expect(tx.salaryComponent.findFirst).toHaveBeenCalledWith({
      where: { id: "component", entityId: "o1", deletedAt: null },
    });
    expect(tx.salaryComponent.update).toHaveBeenCalledWith({
      where: { id: "component" },
      data: expect.objectContaining({
        deletedAt: expect.any(Date),
        deletedByUserId: "u1",
        status: "inactive",
        nameKey: "deleted:component",
        codeKey: null,
      }),
    });
    expect(tx.salaryComponent.delete).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ action: "DELETE", resourceId: "component" }),
      }),
    );
  });

  it("history only: soft deletes when only past salaries used it", async () => {
    const res = await call(salaryComponentRouter, "delete", "/:id", {
      params: { id: "component" },
    });
    expect(res.statusCode).toBe(200);
    expect(tx.employeeCompensationLine.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          compensation: expect.objectContaining({ status: { in: ["current", "scheduled"] } }),
        }),
      }),
    );
    expect(tx.salaryComponent.delete).not.toHaveBeenCalled();
  });

  it("refuses while a template, a current salary or a formula uses it, and lists them", async () => {
    tx.salaryTemplateLine.findMany
      .mockResolvedValueOnce([{ template: { id: "t1", name: "Standard" } }])
      .mockResolvedValueOnce([
        {
          formula: "LUNCH * 0.1",
          component: { name: "Meal top-up" },
          template: { id: "t2", name: "Sales" },
        },
      ]);
    tx.employeeCompensationLine.findMany.mockResolvedValue([
      {
        compensation: {
          id: "c1",
          membershipId: "m9",
          membership: { user: { firstName: "Asha", lastName: "Rao" } },
        },
      },
    ]);
    const res = await call(salaryComponentRouter, "delete", "/:id", {
      params: { id: "component" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({
      code: "component_in_use",
      data: {
        templates: [{ id: "t1", name: "Standard" }],
        employees: [{ membershipId: "m9", compensationId: "c1", name: "Asha Rao" }],
        formulas: [{ kind: "template", id: "t2", name: "Sales: Meal top-up" }],
      },
    });
    expect(tx.salaryComponent.update).not.toHaveBeenCalled();
  });
});

describe("saving salary components", () => {
  const body = {
    name: "Meal top-up",
    componentType: "earning",
    calculationMethod: "custom_formula",
  };
  beforeEach(() => {
    db.salaryComponent.findMany.mockReset().mockResolvedValue([{ name: "Basic", code: "BASIC" }]);
    db.salaryComponent.findFirst.mockReset().mockResolvedValue(null);
    db.salaryComponent.create.mockReset().mockImplementation(({ data }) => ({
      id: "new",
      createdAt: new Date(),
      updatedAt: new Date(),
      ...data,
    }));
  });

  it("rejects a formula that ends early", async () => {
    const res = await call(salaryComponentRouter, "post", "/", {
      body: { ...body, defaultFormula: "BASIC *" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ code: "formula_syntax" });
    expect(db.salaryComponent.create).not.toHaveBeenCalled();
  });

  it("rejects a formula naming a component that does not exist", async () => {
    const res = await call(salaryComponentRouter, "post", "/", {
      body: { ...body, defaultFormula: "LUNCH * 2" },
    });
    expect(res.statusCode).toBe(400);
    expect(res.body).toMatchObject({ code: "formula_unknown_ref" });
  });

  it("saves a formula that names known components", async () => {
    const res = await call(salaryComponentRouter, "post", "/", {
      body: { ...body, defaultFormula: "min(BASIC * 0.1, 12000)" },
    });
    expect(res.statusCode).toBe(201);
  });

  it("needs a base component for a payroll-only % of component deduction", async () => {
    const res = await call(salaryComponentRouter, "post", "/", {
      body: {
        name: "Welfare",
        componentType: "deduction",
        calculationMethod: "percent_of_component",
        defaultPercent: 1,
        appliesIn: "payroll",
      },
    });
    expect(res.statusCode).toBe(400);
  });

  it("only earnings can be variable pay", async () => {
    const save = (componentType: string) =>
      call(salaryComponentRouter, "post", "/", {
        body: { name: "Extra", componentType, calculationMethod: "fixed", variablePay: true },
      });
    expect((await save("deduction")).statusCode).toBe(400);
    expect((await save("earning")).body).toMatchObject({ data: { variablePay: true } });
  });

  it("checks a formula as the user types", async () => {
    const res = await call(salaryComponentRouter, "post", "/validate-formula", {
      body: { formula: "LUNCH * 2" },
    });
    expect(res.body).toMatchObject({ success: true, data: { ok: false } });
    const good = await call(salaryComponentRouter, "post", "/validate-formula", {
      body: { formula: "BASIC * 0.4" },
    });
    expect(good.body).toMatchObject({ success: true, data: { ok: true, sample: 400 } });
  });

  it("rename keeps formulas valid: refuses to rename a component a formula names", async () => {
    db.salaryComponent.findFirst
      .mockResolvedValueOnce({ id: "basic", name: "Basic", code: "BASIC", appliesIn: "structure" })
      .mockResolvedValueOnce(null);
    db.salaryTemplateLine.findMany.mockResolvedValue([
      {
        formula: "BASIC * 0.4",
        component: { name: "HRA" },
        template: { id: "t1", name: "Standard" },
      },
    ]);
    const res = await call(salaryComponentRouter, "put", "/:id", {
      params: { id: "basic" },
      body: {
        name: "Basic Pay",
        code: "BP",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
      },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ code: "component_in_use" });
    expect(db.salaryComponent.update).not.toHaveBeenCalled();
  });
});

describe("same-date salary corrections", () => {
  const membershipId = "00000000-0000-4000-8000-000000000001";
  const templateId = "00000000-0000-4000-8000-000000000002";
  const previousId = "00000000-0000-4000-8000-000000000003";
  const date = new Date("2026-01-01");
  const end = new Date("2026-05-31");
  const previous = {
    id: previousId,
    membershipId,
    templateId,
    annualCtc: "120000",
    currency: "INR",
    status: "historical",
    effectiveFrom: date,
    effectiveTo: end,
    changeReason: null,
  };
  const body = { membershipId, templateId, annualCtc: 144000, effectiveFrom: "2026-01-01" };

  beforeEach(() => {
    vi.spyOn(employeeAccess, "ensureMemberAccessible").mockResolvedValue({} as never);
    vi.spyOn(payrollService, "estimateArrears").mockResolvedValue([]);
    vi.spyOn(payrollService, "loadSalaryVersions").mockResolvedValue([]);
    vi.spyOn(payrollService, "findMissingPayslips").mockResolvedValue([]);
    db.payslip.findMany.mockReset().mockResolvedValue([]);
    db.salaryComponent.findMany.mockReset().mockResolvedValue([]);
    db.salaryComponent.findFirst.mockReset().mockResolvedValue(null);
    db.membership.findFirst.mockResolvedValue({ id: membershipId, organizationId: "o1" });
    db.salaryTemplate.findFirst.mockReset().mockResolvedValue({
      id: templateId,
      name: "Monthly salary",
      status: "active",
      currency: "INR",
      version: 1,
      lines: [
        {
          componentId: "basic",
          component: {
            name: "Basic",
            componentType: "earning",
            payFrequency: "monthly",
            taxable: true,
          },
          calculationMethod: "percent_of_ctc",
          percent: "100",
          sortOrder: 0,
        },
      ],
    });
    db.employeeCompensation.findFirst.mockResolvedValue({ id: previousId });
    db.employeeCompensation.findMany.mockReset().mockResolvedValue([]);
    tx.employeeCompensation.findMany
      .mockReset()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        previous,
        {
          id: "later",
          status: "current",
          effectiveFrom: new Date("2026-06-01"),
          effectiveTo: null,
        },
      ]);
    tx.employeeCompensation.create.mockResolvedValue({
      ...previous,
      id: "replacement",
      annualCtc: "144000",
      templateNameSnapshot: "Monthly salary",
      createdAt: date,
      updatedAt: date,
      supersedesId: previousId,
      changeReason: "Correction",
    });
    tx.salaryTemplate.findFirst.mockResolvedValue({ id: templateId });
  });

  describe("TDS details", () => {
    const year = currentTaxYear();
    const details = {
      ownPay: 0,
      ownTax: 0,
      previousCompany: "Acme",
      previousPay: 370_000,
      previousTax: 30_000,
    };
    const assign = (salaryTds?: unknown) =>
      call(compensationRouter, "post", "/", {
        body: { ...body, confirm: true, replaceVersionId: previousId, salaryTds },
      });

    it("keeps saved details when a raise does not send new ones", async () => {
      expect((await assign()).statusCode).toBe(201);
      expect(tx.employeeTds.create).not.toHaveBeenCalled();
    });

    it("saves new details for the tax year and records who changed what", async () => {
      tx.salaryComponent.findFirst.mockResolvedValue({ id: "tds" });
      tx.employeeTds.findMany.mockResolvedValueOnce([
        { taxYear: year, details: { ...details, previousPay: 300_000, previousTax: 10_000 } },
      ]);
      expect((await assign(details)).statusCode).toBe(201);
      expect(tx.employeeTds.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          entityId: "o1",
          membershipId,
          taxYear: year,
          details,
          createdByUserId: "u1",
        }),
      });
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          resourceType: "employee_tds",
          changedFields: ["tdsPreviousPay", "tdsPreviousTax"],
          updatedValues: { tdsPreviousPay: "[redacted]", tdsPreviousTax: "[redacted]" },
        }),
      });
    });

    it("does nothing when the same details are saved again", async () => {
      tx.salaryComponent.findFirst.mockResolvedValue({ id: "tds" });
      tx.employeeTds.findMany.mockResolvedValueOnce([{ taxYear: year, details }]);
      await assign(details);
      expect(tx.employeeTds.create).not.toHaveBeenCalled();
    });

    it("refuses details while TDS (India) is off", async () => {
      tx.salaryComponent.findFirst.mockResolvedValue(null);
      expect((await assign(details)).body).toMatchObject({ code: "invalid_tds_assignment" });
    });

    it("estimates TDS on what is paid, not on a Gross line that only describes it", async () => {
      const line = (id: string, name: string, percent: string, base: string | null) => ({
        componentId: id,
        component: { name, componentType: "earning", payFrequency: "monthly", taxable: true },
        calculationMethod: base ? "percent_of_component" : "percent_of_ctc",
        referenceComponentId: base,
        percent,
        sortOrder: 0,
      });
      db.salaryTemplate.findFirst.mockResolvedValue({
        id: templateId,
        name: "Monthly salary",
        status: "active",
        currency: "INR",
        version: 1,
        lines: [
          line("gross", "Monthly Gross", "100", null),
          line("basic", "Basic", "50", "gross"),
          line("hra", "House Rent Allowance", "50", "gross"),
        ],
      });
      db.salaryComponent.findFirst.mockResolvedValue({ tdsSettings: null });
      db.payslip.findMany.mockResolvedValueOnce([]);
      db.membership.findFirst.mockResolvedValueOnce({
        id: membershipId,
        organizationId: "o1",
        joinedOn: null,
        rejoinedOn: null,
        lastWorkingDay: null,
        employmentStints: [],
      });
      const res = await call(compensationRouter, "post", "/preview", {
        body: { ...body, annualCtc: 2_400_000, salaryTds: details },
      });
      expect(res.body).toMatchObject({
        data: {
          tds: { working: { thisMonth: 200_000, previousPay: 370_000 } },
          professionalTaxSlabs: DEFAULT_PROFESSIONAL_TAX_SLABS,
        },
      });
    });

    it("says details are saved, without amounts, to someone who may not see them", async () => {
      const ask = async (permissions: string[]) => {
        db.salaryComponent.findFirst.mockResolvedValueOnce({ id: "tds" });
        db.employeeTds.findMany.mockResolvedValueOnce([{ taxYear: year, details }]);
        db.payslip.findMany.mockResolvedValueOnce([]);
        const res = await call(compensationRouter, "get", "/tds-details", {
          query: { membershipId, from: "2026-01-01" },
          permissions,
        });
        return (res.body as { data: unknown }).data;
      };
      expect(await ask([])).toMatchObject({ saved: true, details: null });
      expect(await ask(["people.reveal_sensitive"])).toMatchObject({
        details: { previousTax: 30_000 },
      });
    });
  });

  const optionalTemplate = {
    id: templateId,
    name: "Monthly salary",
    status: "active",
    currency: "INR",
    version: 1,
    lines: [
      {
        componentId: "basic",
        component: {
          name: "Basic",
          code: "BASIC",
          componentType: "earning",
          payFrequency: "monthly",
          taxable: true,
          appliesToAll: true,
        },
        calculationMethod: "percent_of_ctc",
        percent: "50",
        sortOrder: 0,
      },
      {
        componentId: "lunch",
        component: {
          name: "Lunch Allowance",
          code: "LUNCH",
          componentType: "earning",
          payFrequency: "monthly",
          taxable: true,
          appliesToAll: false,
        },
        calculationMethod: "fixed",
        amount: "24000",
        sortOrder: 1,
      },
      {
        componentId: "special",
        component: {
          name: "Special",
          code: null,
          componentType: "earning",
          payFrequency: "monthly",
          taxable: true,
          appliesToAll: true,
        },
        calculationMethod: "remaining_of_ctc",
        sortOrder: 2,
      },
    ],
  };

  it("leaves out an optional component that was not ticked and keeps CTC whole", async () => {
    db.salaryTemplate.findFirst.mockReset().mockResolvedValue(optionalTemplate);
    const res = await call(compensationRouter, "post", "/preview", {
      body: { ...body, optionalComponentIds: [] },
    });
    const data = (
      res.body as {
        data: {
          lines: Array<{ componentId: string }>;
          allocationTotal: number;
          optionalComponents: unknown[];
        };
      }
    ).data;
    expect(data.lines.map((line) => line.componentId)).toEqual(["basic", "special"]);
    expect(data.allocationTotal).toBe(144_000);
    expect(data.optionalComponents).toEqual([
      { componentId: "lunch", name: "Lunch Allowance", chosen: false, locked: false },
    ]);
  });

  it("pays an optional component that was ticked", async () => {
    db.salaryTemplate.findFirst.mockReset().mockResolvedValue(optionalTemplate);
    const res = await call(compensationRouter, "post", "/preview", {
      body: { ...body, optionalComponentIds: ["lunch"] },
    });
    const data = (res.body as { data: { lines: Array<{ componentId: string }> } }).data;
    expect(data.lines.map((line) => line.componentId)).toContain("lunch");
  });

  describe("an optional payroll-only deduction", () => {
    const lunch = {
      id: "lunch-deduction",
      name: "Lunch",
      calculationMethod: "fixed",
      defaultAmount: "12000",
      taxable: false,
      prorate: true,
      appliesToAll: false,
    };
    beforeEach(() => {
      db.salaryComponent.findMany.mockResolvedValue([lunch]);
    });

    it.each([
      { ticked: [], deducted: [] },
      { ticked: ["lunch-deduction"], deducted: [{ name: "Lunch", monthlyAmount: 1_000 }] },
    ])("is previewed when ticked: $ticked", async ({ ticked, deducted }) => {
      const res = await call(compensationRouter, "post", "/preview", {
        body: { ...body, optionalComponentIds: ticked },
      });
      expect(res.body).toMatchObject({
        data: {
          optionalComponents: [
            {
              componentId: "lunch-deduction",
              name: "Lunch",
              chosen: ticked.length > 0,
              locked: false,
            },
          ],
          payrollDeductions: deducted,
        },
      });
    });

    it("is saved on the salary, and ids that are not one are dropped", async () => {
      await call(compensationRouter, "post", "/", {
        body: {
          ...body,
          confirm: true,
          replaceVersionId: previousId,
          optionalComponentIds: ["lunch-deduction", "basic"],
        },
      });
      expect(tx.employeeCompensation.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ optionalPayrollIds: ["lunch-deduction"] }),
        }),
      );
    });

    // Lunch is on the salary in effect on the requested date, and not on the later one.
    it.each([
      { sent: "nothing", ticks: {}, kept: ["lunch-deduction"] },
      { sent: "an empty list", ticks: { optionalComponentIds: [] }, kept: [] },
    ])("previews what will be saved when the caller sends $sent", async ({ ticks, kept }) => {
      const versions = [
        { ...previous, optionalPayrollIds: ["lunch-deduction"] },
        {
          ...previous,
          id: "later",
          status: "current",
          effectiveFrom: new Date("2026-06-01"),
          effectiveTo: null,
          optionalPayrollIds: [],
        },
      ];
      db.employeeCompensation.findMany.mockResolvedValueOnce(versions);
      tx.employeeCompensation.findMany
        .mockReset()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce(versions);

      const preview = await call(compensationRouter, "post", "/preview", {
        body: { ...body, ...ticks },
      });
      expect(preview.body).toMatchObject({
        data: {
          optionalComponents: [{ componentId: "lunch-deduction", chosen: kept.length > 0 }],
          payrollDeductions: kept.map(() => ({ name: "Lunch", monthlyAmount: 1_000 })),
        },
      });

      await call(compensationRouter, "post", "/", {
        body: { ...body, ...ticks, confirm: true, replaceVersionId: previousId },
      });
      expect(tx.employeeCompensation.create).toHaveBeenLastCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ optionalPayrollIds: kept }) }),
      );
    });
  });

  it("includes the target id in a same-date preview without writing", async () => {
    const res = await call(compensationRouter, "post", "/preview", { body });
    expect(res.body).toMatchObject({ data: { replacement: { id: previousId } } });
    expect(tx.employeeCompensation.update).not.toHaveBeenCalled();
  });

  it("supersedes the exact old version, audits both values, and preserves published payroll", async () => {
    const res = await call(compensationRouter, "post", "/", {
      body: { ...body, confirm: true, replaceVersionId: previousId, changeReason: "Correction" },
    });
    expect(res.statusCode).toBe(201);
    expect(tx.employeeCompensation.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: previousId },
      data: { status: "superseded" },
    });
    expect(tx.employeeCompensation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          annualCtc: 144000,
          effectiveFrom: date,
          effectiveTo: end,
          supersedesId: previousId,
        }),
      }),
    );
    expect(tx.employeeCompensation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          lines: {
            create: [expect.objectContaining({ componentId: "basic", componentCode: null })],
          },
        }),
      }),
    );
    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "CORRECT",
          resourceId: "replacement",
          changedFields: expect.arrayContaining(["versionId", "annualCtc", "changeReason"]),
          previousValues: expect.objectContaining({
            versionId: previousId,
            annualCtc: "[redacted]",
          }),
          updatedValues: expect.objectContaining({
            versionId: "replacement",
            annualCtc: "[redacted]",
            changeReason: "Correction",
          }),
        }),
      }),
    );
    expect(payrollService.estimateArrears).toHaveBeenCalledWith(db, "o1", membershipId);
    expect(tx.payslip.updateMany).not.toHaveBeenCalled();
    expect(tx.employeeCompensationLine.deleteMany).not.toHaveBeenCalled();
  });

  it("uses an older salary from its date onwards and keeps the replaced one in history", async () => {
    const res = await call(compensationRouter, "post", "/", {
      body: { ...body, effectiveFrom: "2026-05-01", confirm: true, replaceLater: true },
    });
    expect(res.statusCode).toBe(201);
    expect(tx.employeeCompensation.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ["later"] }, entityId: "o1" },
      data: { status: "superseded" },
    });
    expect(tx.employeeCompensation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "current", effectiveTo: null }),
      }),
    );
  });

  it("names draft payslips that still have the old salary", async () => {
    db.payslip.findMany.mockResolvedValue([{ run: { periodYear: 2026, periodMonth: 5 } }]);
    const res = await call(compensationRouter, "post", "/", {
      body: { ...body, confirm: true, replaceVersionId: previousId },
    });
    expect(res.body).toMatchObject({
      warning: { code: "drafts_outdated", message: expect.stringContaining("May 2026") },
    });
  });

  it("names the payrolls that have no payslip for this person", async () => {
    const months = [
      { runId: "r5", membershipId, name: "Varsha", year: 2026, month: 5, closed: true },
      { runId: "r11", membershipId, name: "Varsha", year: 2026, month: 11, closed: false },
    ];
    vi.mocked(payrollService.findMissingPayslips).mockResolvedValue(months);
    const res = await call(compensationRouter, "post", "/", {
      body: { ...body, confirm: true, replaceVersionId: previousId },
    });
    expect(payrollService.findMissingPayslips).toHaveBeenCalledWith(db, "o1", { membershipId });
    expect(res.body).toMatchObject({
      missingMonths: [
        { month: "2026-05", label: "May 2026", closed: true },
        { month: "2026-11", label: "November 2026", closed: false },
      ],
    });
  });

  it("previews what payroll deducts although the template does not list it", async () => {
    const component = (id: string, name: string) => ({
      id,
      name,
      calculationMethod: "fixed",
      defaultAmount: "2400",
      taxable: false,
      prorate: true,
    });
    db.salaryComponent.findMany.mockResolvedValue([
      component("esi", "ESI"),
      component("pf", "Employee PF"),
    ]);
    const res = await call(compensationRouter, "post", "/preview", { body });
    // This salary has no PF, so payroll takes none.
    expect((res.body as { data: { payrollDeductions: unknown } }).data.payrollDeductions).toEqual([
      { name: "ESI", monthlyAmount: 200 },
    ]);
  });

  it("previews a planned raise and a date before joining", async () => {
    vi.spyOn(payrollService, "loadSalaryVersions").mockResolvedValue([
      { effectiveFrom: "2026-06-01" },
      { effectiveFrom: "2999-01-01" },
    ] as never);
    db.membership.findFirst.mockResolvedValue({
      id: membershipId,
      organizationId: "o1",
      joinedOn: new Date("2026-02-01"),
      rejoinedOn: null,
      lastWorkingDay: null,
      employmentStints: [],
    });
    const ask = async (effectiveFrom: string) =>
      (await call(compensationRouter, "post", "/preview", { body: { ...body, effectiveFrom } }))
        .body;
    expect(await ask("2026-01-01")).toMatchObject({
      data: { nextRaiseOn: "2999-01-01", beforeJoining: true },
    });
    expect(await ask("2026-02-01")).toMatchObject({ data: { beforeJoining: false } });
  });

  it("rejects a stale confirmation before writing the correction", async () => {
    const res = await call(compensationRouter, "post", "/", {
      body: { ...body, confirm: true, replaceVersionId: "00000000-0000-4000-8000-000000000005" },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ code: "replacement_changed" });
    expect(tx.employeeCompensation.create).not.toHaveBeenCalled();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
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
        where: { id: template.id, entityId: "o1", status: { not: "deleted" } },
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

describe("deleting salary templates", () => {
  beforeEach(() => {
    tx.salaryTemplate.findFirst.mockResolvedValue({ id: "template", name: "Regular salary" });
    tx.employeeCompensation.count.mockReset();
  });

  it("deletes an unused template", async () => {
    tx.employeeCompensation.count.mockResolvedValue(0);
    const res = await call(salaryTemplateRouter, "delete", "/:id", { params: { id: "template" } });
    expect(res.body).toEqual({ success: true, data: { id: "template" } });
    expect(tx.salaryTemplate.delete).toHaveBeenCalledWith({ where: { id: "template" } });
    expect(tx.salaryTemplate.update).not.toHaveBeenCalled();
  });

  it("leaves the template active when the user needs to reassign employees", async () => {
    tx.employeeCompensation.count.mockResolvedValue(2);
    const res = await call(salaryTemplateRouter, "delete", "/:id", { params: { id: "template" } });
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ code: "template_in_use", data: { assignmentCount: 2 } });
    expect(tx.employeeCompensation.count).toHaveBeenCalledWith({
      where: expect.objectContaining({
        entityId: "o1",
        templateId: "template",
        status: { in: ["current", "scheduled"] },
      }),
    });
    expect(tx.salaryTemplate.update).not.toHaveBeenCalled();
    expect(tx.salaryTemplate.delete).not.toHaveBeenCalled();
  });

  it("removes a formerly assigned template from the catalogue and preserves its historical row", async () => {
    tx.employeeCompensation.count.mockResolvedValueOnce(0).mockResolvedValueOnce(3);
    const res = await call(salaryTemplateRouter, "delete", "/:id", { params: { id: "template" } });
    expect(res.body).toEqual({ success: true, data: { id: "template" } });
    expect(tx.salaryTemplate.update).toHaveBeenCalledWith({
      where: { id: "template" },
      data: { status: "deleted", nameKey: "deleted:template" },
    });
    expect(tx.salaryTemplate.delete).not.toHaveBeenCalled();
    expect(tx.payslip.updateMany).not.toHaveBeenCalled();
  });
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
          memberships: [{ organizationId: "o1", designation: { name: "Payroll Lead" } }],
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

  describe("after a move from another entity", () => {
    const moved = () => {
      db.membership.findMany.mockResolvedValue([{ id: "m1", userId: "u1", organizationId: "o1" }]);
      db.employeeMove.findMany.mockResolvedValue([
        {
          fromMembershipId: "old-m",
          fromOrganizationId: "old-o",
          toMembershipId: "m1",
          effectiveOn: new Date("2026-06-01T00:00:00.000Z"),
          fromOrganization: { name: "Entity A" },
        },
      ]);
    };
    afterEach(() => {
      db.membership.findMany.mockResolvedValue([]);
      db.employeeMove.findMany.mockResolvedValue([]);
    });
    const scope = [
      { entityId: "o1", membershipId: "m1" },
      {
        entityId: "old-o",
        membershipId: "old-m",
        run: { periodStart: { lt: new Date("2026-06-01T00:00:00.000Z") } },
      },
    ];

    it("reads the old entity only through the move, for the employee", async () => {
      moved();
      db.payslip.findMany.mockResolvedValue([]);
      db.payslip.findFirst.mockResolvedValue(null);
      await call(mePayslipRouter, "get", "/", { query: {} });
      expect(db.payslip.findMany.mock.lastCall![0].where).toEqual({
        OR: scope,
        status: "published",
      });
      await call(mePayslipRouter, "get", "/:id", { params: { id: "p1" } });
      expect(db.payslip.findFirst.mock.lastCall![0].where).toEqual({
        id: "p1",
        status: "published",
        OR: scope,
      });
    });

    it("never reads the old entity for an admin", async () => {
      moved();
      db.payslip.findFirst.mockResolvedValue(null);
      const res = await call(payrollEmployeeRouter, "get", "/:membershipId/payslips/:payslipId", {
        params: { membershipId: "m1", payslipId: "p1" },
      });
      expect(res.statusCode).toBe(404);
      expect(db.payslip.findFirst.mock.lastCall![0].where).toEqual({
        id: "p1",
        status: { in: ["finalized", "published"] },
        entityId: "o1",
        membershipId: "m1",
      });
    });

    it("ignores a membership of another entity put in the address", async () => {
      db.payslip.findFirst.mockResolvedValue(null);
      await call(payrollEmployeeRouter, "get", "/:membershipId/payslips/:payslipId", {
        params: { membershipId: "old-m", payslipId: "p1" },
      });
      expect(db.payslip.findFirst.mock.lastCall![0].where).toMatchObject({
        entityId: "o1",
        membershipId: "old-m",
      });
    });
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

describe("offboarded employees", () => {
  it("leaves them out of the people with no payslip, even on an older calculation", async () => {
    const day = new Date("2026-12-01T00:00:00Z");
    const left = { membershipId: "left", name: "Left", employeeNumber: "1", reason: "No salary" };
    const here = { membershipId: "here", name: "Here", employeeNumber: "2", reason: "No salary" };
    const run = {
      id: "r1",
      entityId: "o1",
      periodYear: 2026,
      periodMonth: 12,
      periodStart: day,
      periodEnd: new Date("2026-12-31T00:00:00Z"),
      currency: "INR",
      excluded: [left, here],
      calculatedAt: day,
      createdAt: day,
      closedAt: null,
    };
    db.payrollRun.findFirst.mockResolvedValue(run);
    db.payrollRun.findFirstOrThrow.mockResolvedValue(run);
    db.payslip.groupBy.mockResolvedValue([]);
    db.payslip.findMany.mockResolvedValue([]);
    db.membership.findMany.mockResolvedValue([{ id: "left" }]);
    vi.spyOn(payrollService, "activePeriodLocks").mockResolvedValue([]);
    vi.spyOn(payrollService, "findMissingPayslips").mockResolvedValue([]);

    const res = await call(payrollRunRouter, "get", "/:id", { params: { id: "r1" } });

    expect(db.membership.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: "o1",
        id: { in: ["left", "here"] },
        employmentStatus: "exited",
      },
      select: { id: true },
    });
    expect((res.body as { data: { excluded: unknown } }).data.excluded).toEqual([here]);
  });

  it.each([
    { query: { status: "current" }, hidden: true },
    { query: { status: "scheduled" }, hidden: true },
    { query: { status: "current", membershipId: "left" }, hidden: false },
    { query: { status: "assigned" }, hidden: false },
  ])("salary list for $query hides them: $hidden", async ({ query, hidden }) => {
    vi.spyOn(employeeAccess, "loadDirectoryViewer").mockResolvedValue({} as never);
    vi.spyOn(employeeAccess, "resolvePermissionScope").mockResolvedValue("ORGANIZATION" as never);
    vi.spyOn(employeeAccess, "directoryScopeFilter").mockResolvedValue(null);
    tx.employeeCompensation.findMany.mockResolvedValue([]);
    db.employeeCompensation.findMany.mockResolvedValue([]);

    await call(compensationRouter, "get", "/", { query });

    const { where } = db.employeeCompensation.findMany.mock.calls[0]![0];
    expect(where.membership.AND).toEqual(hidden ? [{ employmentStatus: { not: "exited" } }] : []);
  });
});

describe("people with a salary but no payslip", () => {
  const day = new Date("2026-06-01T00:00:00Z");
  const run = {
    id: "r1",
    entityId: "o1",
    periodYear: 2026,
    periodMonth: 6,
    periodStart: day,
    periodEnd: new Date("2026-06-30T00:00:00Z"),
    currency: "INR",
    excluded: [
      {
        membershipId: "varsha",
        name: "Varsha",
        employeeNumber: "1",
        reason: "No salary is assigned for this month.",
      },
      { membershipId: "ravi", name: "Ravi", employeeNumber: "2", reason: "Different currencies." },
    ],
    calculatedAt: day,
    createdAt: day,
    closedAt: null,
  };
  const missing = (membershipId: string, name: string) => ({
    runId: "r1",
    membershipId,
    name,
    year: 2026,
    month: 6,
    closed: false,
  });

  beforeEach(() => {
    db.payrollRun.findFirst.mockResolvedValue(run);
    db.payrollRun.findFirstOrThrow.mockResolvedValue(run);
    db.payslip.groupBy.mockResolvedValue([]);
    db.payslip.findMany.mockResolvedValue([]);
    db.membership.findMany.mockResolvedValue([]);
    db.membership.findFirst.mockResolvedValue({ id: "varsha" });
    db.organization.findUniqueOrThrow.mockResolvedValue({ anniversaryAlertMonths: null });
    vi.spyOn(payrollService, "activePeriodLocks").mockResolvedValue([]);
    vi.spyOn(payrollService, "findMissingPayslips").mockResolvedValue([
      missing("varsha", "Varsha"),
      missing("ravi", "Ravi"),
    ]);
    vi.spyOn(payrollService, "addMissingPayslips").mockResolvedValue([missing("varsha", "Varsha")]);
  });

  it("lists them on the payroll, and drops only the reason their new salary settled", async () => {
    const res = await call(payrollRunRouter, "get", "/:id", { params: { id: "r1" } });
    expect(payrollService.findMissingPayslips).toHaveBeenCalledWith(db, "o1", { runId: "r1" });
    expect((res.body as { data: unknown }).data).toMatchObject({
      missingPeople: [
        { membershipId: "varsha", name: "Varsha" },
        { membershipId: "ravi", name: "Ravi" },
      ],
      excluded: [{ membershipId: "ravi" }],
    });
  });

  it("locks payroll before adding, and ignores months sent by the browser", async () => {
    const order: string[] = [];
    tx.$queryRawUnsafe.mockImplementation(async () => void order.push("lock"));
    vi.mocked(payrollService.addMissingPayslips).mockImplementation(async () => {
      order.push("add");
      return [missing("varsha", "Varsha")];
    });
    const res = await call(payrollRunRouter, "post", "/add-missing", {
      body: { membershipId: "varsha", months: ["2026-01"] },
      user: { id: "u1", firstName: "Finance" },
    });
    expect(order).toEqual(["lock", "add"]);
    expect(payrollService.addMissingPayslips).toHaveBeenCalledWith(tx, {
      entityId: "o1",
      membershipId: "varsha",
      runId: undefined,
      actorUserId: "u1",
      actorName: "Finance",
    });
    expect(res.body).toEqual({
      success: true,
      data: { added: [{ month: "2026-06", label: "June 2026", closed: false }], run: null },
    });
  });

  it("returns the refreshed payroll when one is named", async () => {
    const res = await call(payrollRunRouter, "post", "/add-missing", {
      body: { membershipId: "varsha", runId: "r1" },
    });
    expect(payrollService.addMissingPayslips).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({ runId: "r1" }),
    );
    expect(res.body).toMatchObject({ data: { run: { id: "r1" } } });
  });

  it("refuses a person or a payroll from another entity", async () => {
    db.membership.findFirst.mockResolvedValue(null);
    const person = await call(payrollRunRouter, "post", "/add-missing", {
      body: { membershipId: "elsewhere" },
    });
    expect(person.statusCode).toBe(404);
    expect(db.membership.findFirst).toHaveBeenCalledWith({
      where: { id: "elsewhere", organizationId: "o1" },
      select: { id: true },
    });

    db.membership.findFirst.mockResolvedValue({ id: "varsha" });
    db.payrollRun.findFirst.mockResolvedValue(null);
    const payroll = await call(payrollRunRouter, "post", "/add-missing", {
      body: { membershipId: "varsha", runId: "elsewhere" },
    });
    expect(payroll.statusCode).toBe(404);
    expect(db.payrollRun.findFirst).toHaveBeenCalledWith({
      where: { id: "elsewhere", entityId: "o1" },
      select: { id: true },
    });
    expect(payrollService.addMissingPayslips).not.toHaveBeenCalled();
  });

  it("passes on why a month could not be added", async () => {
    vi.mocked(payrollService.addMissingPayslips).mockRejectedValue(new HttpError(409, "Why"));
    const res = await call(payrollRunRouter, "post", "/add-missing", {
      body: { membershipId: "varsha" },
    });
    expect([res.statusCode, res.body]).toEqual([409, { success: false, message: "Why" }]);
  });
});

describe("locking a payroll month", () => {
  const day = new Date("2026-06-01T00:00:00Z");
  const june = {
    id: "r1",
    entityId: "o1",
    periodYear: 2026,
    periodMonth: 6,
    periodStart: day,
    periodEnd: new Date("2026-06-30T00:00:00Z"),
    currency: "INR",
    excluded: [],
    calculatedAt: day,
    createdAt: day,
    closedAt: null,
  };
  const juneLock = {
    id: "lock-6",
    periodName: "Payroll June 2026",
    startDate: june.periodStart,
    endDate: june.periodEnd,
  };

  beforeEach(() => {
    db.payrollRun.findFirst.mockResolvedValue(june);
    db.payrollRun.findFirstOrThrow.mockResolvedValue(june);
    tx.payrollRun.findUniqueOrThrow.mockResolvedValue(june);
    db.payslip.groupBy.mockResolvedValue([]);
    db.payslip.findMany.mockResolvedValue([]);
    db.membership.findMany.mockResolvedValue([]);
    db.organization.findUniqueOrThrow.mockResolvedValue({ timezone: "Asia/Kolkata" });
    vi.spyOn(payrollService, "activePeriodLocks").mockResolvedValue([juneLock]);
    vi.spyOn(payrollService, "findMissingPayslips").mockResolvedValue([]);
    vi.spyOn(payrollService, "lockPayrollPeriod").mockResolvedValue(true);
  });

  it("locks it, records who did, and returns the lock", async () => {
    vi.mocked(payrollService.activePeriodLocks).mockResolvedValueOnce([]);
    const res = await call(payrollRunRouter, "post", "/:id/lock", { params: { id: "r1" } });
    expect(payrollService.lockPayrollPeriod).toHaveBeenCalledWith(
      tx,
      june,
      "u1",
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    );
    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
    expect(db.auditLog.create.mock.calls[0]![0].data).toMatchObject({
      action: "CREATE",
      resourceType: "payroll_period_lock",
      description: "Locked leave and attendance for June 2026.",
    });
    expect(res.body).toMatchObject({
      data: { periodLocked: true, periodLock: { id: "lock-6", coversMonth: true } },
    });
  });

  it("refuses when another lock already covers part of the month", async () => {
    vi.mocked(payrollService.activePeriodLocks).mockResolvedValue([
      { ...juneLock, periodName: "May cycle", endDate: new Date("2026-06-25T00:00:00Z") },
    ]);
    const res = await call(payrollRunRouter, "post", "/:id/lock", { params: { id: "r1" } });
    expect([res.statusCode, res.body]).toEqual([
      409,
      {
        success: false,
        message: "“May cycle” already locks dates in this month. See Period locks.",
      },
    ]);
    expect(payrollService.lockPayrollPeriod).not.toHaveBeenCalled();
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("refuses while payslips are open or the month is running", async () => {
    vi.mocked(payrollService.activePeriodLocks).mockResolvedValue([]);
    vi.mocked(payrollService.lockPayrollPeriod).mockResolvedValue(false);
    const res = await call(payrollRunRouter, "post", "/:id/lock", { params: { id: "r1" } });
    expect([res.statusCode, res.body]).toEqual([
      409,
      {
        success: false,
        message: "Publish or skip every payslip first. A month can be locked once it is over.",
      },
    ]);
    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("does not find a payroll of another entity", async () => {
    db.payrollRun.findFirst.mockResolvedValue(null);
    const res = await call(payrollRunRouter, "post", "/:id/lock", { params: { id: "r9" } });
    expect(res.statusCode).toBe(404);
    expect(payrollService.lockPayrollPeriod).not.toHaveBeenCalled();
  });

  it("shows in the list which months are locked", async () => {
    const july = {
      ...june,
      id: "r2",
      periodMonth: 7,
      periodStart: new Date("2026-07-01T00:00:00Z"),
      periodEnd: new Date("2026-07-31T00:00:00Z"),
    };
    db.payrollRun.findMany.mockResolvedValue([july, june]);
    const res = await call(payrollRunRouter, "get", "/", {});
    expect((res.body as { data: { runs: unknown } }).data.runs).toMatchObject([
      { id: "r2", periodLocked: false },
      { id: "r1", periodLocked: true },
    ]);
    expect(payrollService.activePeriodLocks).toHaveBeenCalledTimes(1);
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

  it("lists no out-of-date drafts while locked, since nobody can recalculate", async () => {
    tx.payrollPeriodLock.findFirst.mockResolvedValue({ id: "lock-1" });
    const find = vi.spyOn(staleDrafts, "findStaleDrafts");
    const res = await call(payrollRunRouter, "get", "/:id/changes", { params: { id: "r1" } });
    expect(res.body).toEqual({ success: true, data: [] });
    expect(find).not.toHaveBeenCalled();
  });

  it("lists out-of-date drafts once open, and only for this entity's payroll", async () => {
    tx.payrollPeriodLock.findFirst.mockResolvedValue(null);
    const rows = [{ payslipId: "p1", name: "Varsha", reasons: ["Salary changed on 23 Dec"] }];
    const find = vi.spyOn(staleDrafts, "findStaleDrafts").mockResolvedValue(rows);
    const res = await call(payrollRunRouter, "get", "/:id/changes", { params: { id: "r1" } });
    expect(find).toHaveBeenCalledWith(tx, closedRun, "u1");
    expect(res.body).toEqual({ success: true, data: rows });

    db.payrollRun.findFirst.mockResolvedValue(null);
    const other = await call(payrollRunRouter, "get", "/:id/changes", { params: { id: "r9" } });
    expect(other.statusCode).toBe(404);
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

describe("draft payslip edits for extra days, reimbursements and optional components", () => {
  const run = { id: "r1", entityId: "o1", periodYear: 2026, periodMonth: 8, closedAt: null };
  beforeEach(() => {
    db.payrollRun.findFirst.mockResolvedValue(run);
    tx.payrollRun.findUniqueOrThrow.mockResolvedValue(run);
    tx.payrollPeriodLock.findFirst.mockResolvedValue(null);
    tx.payslip.findFirst.mockResolvedValue({ id: "p1", membershipId: "m1", status: "draft" });
    vi.spyOn(payrollService, "calculateRun").mockResolvedValue(undefined as never);
  });

  it("stores extra days worked on a draft", async () => {
    await call(payrollRunRouter, "patch", "/:id/payslips/:payslipId", {
      params: { id: "r1", payslipId: "p1" },
      body: { extraDays: 2 },
    });
    expect(tx.payslip.update).toHaveBeenCalledWith({
      where: { id: "p1" },
      data: { extraDays: 2 },
    });
  });

  it("refuses extra days on a finalized payslip", async () => {
    tx.payslip.findFirst.mockResolvedValue({ id: "p1", membershipId: "m1", status: "finalized" });
    const res = await call(payrollRunRouter, "patch", "/:id/payslips/:payslipId", {
      params: { id: "r1", payslipId: "p1" },
      body: { extraDays: 2 },
    });
    expect(res.statusCode).toBe(409);
    expect(tx.payslip.update).not.toHaveBeenCalled();
  });

  it("adds a finance reimbursement that is not taxable by default", async () => {
    tx.payslipAdjustment.count.mockResolvedValue(0);
    tx.payslipAdjustment.create.mockResolvedValue({ id: "a1" });
    await call(payrollRunRouter, "post", "/:id/payslips/:payslipId/adjustments", {
      params: { id: "r1", payslipId: "p1" },
      body: { kind: "reimbursement", label: "Fuel", amount: 1200 },
    });
    expect(tx.payslipAdjustment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ kind: "reimbursement", taxable: false }),
      }),
    );
  });

  it("repeats an item for six months from this payroll's month", async () => {
    tx.payslipAdjustment.count.mockResolvedValue(0);
    tx.payrollRecurringAdjustment.create.mockResolvedValue({ id: "plan1" });
    tx.payslipAdjustment.create.mockResolvedValue({ id: "a1" });
    const res = await call(payrollRunRouter, "post", "/:id/payslips/:payslipId/adjustments", {
      params: { id: "r1", payslipId: "p1" },
      body: { kind: "deduction", label: "Laptop deduction", amount: 2000, months: 6 },
    });
    expect(res.statusCode).not.toBe(400);
    expect(tx.payrollRecurringAdjustment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        entityId: "o1",
        membershipId: "m1",
        kind: "deduction",
        label: "Laptop deduction",
        amount: 2000,
        taxable: false,
        totalMonths: 6,
        startsFrom: "2026-08",
      }),
      select: { id: true },
    });
    expect(tx.payslipAdjustment.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ recurringId: "plan1", instalment: 1, instalments: 1 }),
      }),
    );
  });

  it("keeps a one-month item as a plain line", async () => {
    tx.payslipAdjustment.count.mockResolvedValue(0);
    tx.payslipAdjustment.create.mockResolvedValue({ id: "a1" });
    await call(payrollRunRouter, "post", "/:id/payslips/:payslipId/adjustments", {
      params: { id: "r1", payslipId: "p1" },
      body: { kind: "earning", label: "Bonus", amount: 500, months: 1 },
    });
    expect(tx.payrollRecurringAdjustment.create).not.toHaveBeenCalled();
  });

  it("refuses to repeat a reimbursement", async () => {
    const res = await call(payrollRunRouter, "post", "/:id/payslips/:payslipId/adjustments", {
      params: { id: "r1", payslipId: "p1" },
      body: { kind: "reimbursement", label: "Fuel", amount: 1200, months: 3 },
    });
    expect(res.statusCode).toBe(400);
  });

  it("skips one month of a repeating item", async () => {
    tx.payslipAdjustment.findFirst.mockResolvedValue({ arrearsFor: null, recurringId: "plan1" });
    await call(payrollRunRouter, "delete", "/:id/payslips/:payslipId/adjustments/:adjustmentId", {
      params: { id: "r1", payslipId: "p1", adjustmentId: "a1" },
      query: {},
    });
    expect(tx.payslipAdjustment.updateMany).toHaveBeenCalledWith({
      where: { id: "a1", payslipId: "p1" },
      data: { amount: 0 },
    });
    expect(tx.payrollRecurringAdjustment.updateMany).not.toHaveBeenCalled();
  });

  it("stops a repeating item", async () => {
    tx.payslipAdjustment.findFirst.mockResolvedValue({ arrearsFor: null, recurringId: "plan1" });
    await call(payrollRunRouter, "delete", "/:id/payslips/:payslipId/adjustments/:adjustmentId", {
      params: { id: "r1", payslipId: "p1", adjustmentId: "a1" },
      query: { stop: "true" },
    });
    expect(tx.payrollRecurringAdjustment.updateMany).toHaveBeenCalledWith({
      where: { id: "plan1", entityId: "o1" },
      data: { stoppedAt: expect.any(Date) },
    });
    expect(tx.payslipAdjustment.deleteMany).toHaveBeenCalledWith({
      where: { id: "a1", payslipId: "p1" },
    });
  });

  it("changes the plan when a repeating item is edited", async () => {
    tx.payslipAdjustment.findFirst.mockResolvedValue({ id: "a1", recurringId: "plan1" });
    tx.payslipAdjustment.updateMany.mockResolvedValue({ count: 1 });
    await call(payrollRunRouter, "patch", "/:id/payslips/:payslipId/adjustments/:adjustmentId", {
      params: { id: "r1", payslipId: "p1", adjustmentId: "a1" },
      body: { kind: "deduction", label: "Laptop", amount: 1500 },
    });
    expect(tx.payrollRecurringAdjustment.update).toHaveBeenCalledWith({
      where: { id: "plan1" },
      data: { kind: "deduction", label: "Laptop", amount: 1500, taxable: false },
    });
  });

  const editLaptop = (body: Record<string, unknown>, recurringId: string | null = "plan1") => {
    tx.payslipAdjustment.findFirst.mockResolvedValue({ id: "a1", recurringId });
    tx.payslipAdjustment.updateMany.mockResolvedValue({ count: 1 });
    // Two months are already taken on other payslips, so this payslip is the third.
    tx.payslipAdjustment.findMany.mockResolvedValue([{ instalments: 1 }, { instalments: null }]);
    return call(payrollRunRouter, "patch", "/:id/payslips/:payslipId/adjustments/:adjustmentId", {
      params: { id: "r1", payslipId: "p1", adjustmentId: "a1" },
      body: { kind: "deduction", label: "Laptop", amount: 1500, ...body },
    });
  };

  it.each([3, 8])("changes a repeating item to %i months", async (months) => {
    await editLaptop({ months });
    expect(tx.payrollRecurringAdjustment.update).toHaveBeenCalledWith({
      where: { id: "plan1" },
      data: {
        kind: "deduction",
        label: "Laptop",
        amount: 1500,
        taxable: false,
        totalMonths: months,
      },
    });
  });

  it("refuses fewer months than are already taken, counting this payslip", async () => {
    const res = await editLaptop({ months: 2 });
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({
      success: false,
      message: "3 months are already taken, counting this payslip. Enter 3 or more.",
    });
    expect(tx.payrollRecurringAdjustment.update).not.toHaveBeenCalled();
    expect(tx.payslipAdjustment.updateMany).not.toHaveBeenCalled();
  });

  it("refuses months on an item that does not repeat", async () => {
    const res = await editLaptop({ months: 4 }, null);
    expect(res.statusCode).toBe(409);
    expect(tx.payslipAdjustment.updateMany).not.toHaveBeenCalled();
  });

  it("refuses to turn a repeating item into a reimbursement", async () => {
    const res = await editLaptop({ kind: "reimbursement" });
    expect(res.statusCode).toBe(409);
    expect(tx.payrollRecurringAdjustment.update).not.toHaveBeenCalled();
  });

  describe("changing lines of a payslip", () => {
    const food = {
      componentId: "food",
      section: "earning",
      label: "Food Allowance",
      calculated: 5000,
      amount: null as number | null,
    };
    const tax = {
      componentId: "pt",
      section: "deduction",
      label: "Professional Tax",
      calculated: 200,
      amount: null as number | null,
    };
    const item = ({ calculated, ...line }: typeof food) => ({ ...line, amount: calculated });
    const save = (
      body: Record<string, unknown>,
      saved: { excludedComponentIds?: string[]; lineChanges?: unknown[] } = {},
      items: unknown[] = [item(food), item(tax)],
    ) => {
      tx.payslip.findUniqueOrThrow.mockResolvedValue(saved);
      tx.payslipItem.findMany.mockResolvedValue(items);
      return call(payrollRunRouter, "patch", "/:id/payslips/:payslipId", {
        params: { id: "r1", payslipId: "p1" },
        body,
      });
    };
    const savedAs = (data: unknown) =>
      expect(tx.payslip.update).toHaveBeenCalledWith({ where: { id: "p1" }, data });

    it("leaves out a line everyone gets", async () => {
      await save({ lines: [{ componentId: "food", excluded: true }] });
      savedAs({ excludedComponentIds: ["food"], lineChanges: [food] });
    });

    it("saves an earning, the tax line it can remove and the days in one step", async () => {
      await save({
        manualLopDays: 2,
        lines: [
          { componentId: "food", excluded: true },
          { componentId: "pt", amount: 150 },
        ],
      });
      savedAs({
        manualLopDays: 2,
        excludedComponentIds: ["food"],
        lineChanges: [food, { ...tax, amount: 150 }],
      });
      expect(tx.payslip.update).toHaveBeenCalledTimes(1);
      expect(payrollService.calculateRun).toHaveBeenCalledTimes(1);
    });

    it("leaves out a Billables reimbursement", async () => {
      const taxi = { ...food, componentId: "b:1", section: "reimbursement", label: "Taxi" };
      await save({ lines: [{ componentId: "b:1", excluded: true }] }, {}, [item(taxi)]);
      savedAs({ excludedComponentIds: ["b:1"], lineChanges: [taxi] });
      expect(tx.payslipItem.findMany.mock.calls.at(-1)?.[0].where.section.in).toContain(
        "reimbursement",
      );
    });

    describe("a lower Billables amount", () => {
      const hotel = {
        ...food,
        componentId: "b:2",
        section: "reimbursement",
        label: "Hotel",
        calculated: 1650,
      };
      const change = (line: Record<string, unknown>, saved = {}) =>
        save({ lines: [{ componentId: "b:2", ...line }] }, saved, [item(hotel)]);

      it("is saved with its reason", async () => {
        await change({ amount: 1500, reason: " Room service not covered " });
        savedAs({
          excludedComponentIds: [],
          lineChanges: [{ ...hotel, amount: 1500, reason: "Room service not covered" }],
        });
      });

      it.each([
        [{ amount: 1500 }, "Enter a reason for paying less than the claim."],
        [{ amount: 1500, reason: "  " }, "Enter a reason for paying less than the claim."],
        [{ amount: 1700, reason: "Extra" }, "A reimbursement cannot be more than its claim."],
      ])("refuses %o", async (line, message) => {
        const res = await change(line);
        expect(res.statusCode).toBe(409);
        expect(res.body).toMatchObject({ message });
        expect(tx.payslip.update).not.toHaveBeenCalled();
      });

      it("is undone by typing the claimed amount again", async () => {
        const saved = { ...hotel, amount: 1500, reason: "Room service not covered" };
        await change({ amount: 1650 }, { lineChanges: [saved] });
        savedAs({ excludedComponentIds: [], lineChanges: [] });
      });

      it("drops the reason when the claim is left out instead", async () => {
        const saved = { ...hotel, amount: 1500, reason: "Room service not covered" };
        await change({ excluded: true }, { lineChanges: [saved] });
        savedAs({ excludedComponentIds: ["b:2"], lineChanges: [hotel] });
      });
    });

    it("saves nothing when one of the lines is not on the payslip", async () => {
      const res = await save({
        lines: [
          { componentId: "food", excluded: true },
          { componentId: "gone", amount: 150 },
        ],
      });
      expect(res.statusCode).toBe(409);
      expect(tx.payslip.update).not.toHaveBeenCalled();
      expect(payrollService.calculateRun).not.toHaveBeenCalled();
    });

    it("saves a typed amount, also over a line that was left out", async () => {
      await save(
        { lines: [{ componentId: "food", amount: 1200.5 }] },
        { excludedComponentIds: ["food"], lineChanges: [food] },
        [],
      );
      savedAs({ excludedComponentIds: [], lineChanges: [{ ...food, amount: 1200.5 }] });
    });

    it("puts a line back as calculated", async () => {
      await save(
        { lines: [{ componentId: "food", excluded: false }] },
        { excludedComponentIds: ["food", "lunch"], lineChanges: [food] },
        [],
      );
      savedAs({ excludedComponentIds: ["lunch"], lineChanges: [] });
    });

    it.each([{ amount: 0 }, { amount: -5 }, { amount: 1.234 }, { amount: 5, excluded: true }, {}])(
      "refuses %o",
      async (change) => {
        const res = await save({ lines: [{ componentId: "food", ...change }] });
        expect(res.statusCode).toBe(400);
        expect(tx.payslip.update).not.toHaveBeenCalled();
      },
    );
  });
});
