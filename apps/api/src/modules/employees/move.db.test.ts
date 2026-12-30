import { Readable } from "node:stream";
/**
 * Runs against a real, throwaway MySQL database with every migration deployed:
 *   MOVE_DB_TEST=1 DATABASE_URL=mysql://... npx vitest run move.db.test
 * It only adds its own entities and never touches other rows.
 */
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import { employeeNumberTaken } from "../../lib/employee-number.js";
import { loadEarlierEmployment } from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import * as dayEngine from "../attendance/attendance-day-engine.js";
import { payrollPeriod } from "../payroll/payslip-calc.js";
import { loadPayslipDetail, personPayslips } from "../payroll/payslip-read.js";
import { applyPayslipAction, calculateRun } from "../payroll/payroll-run.service.js";
import { professionalTaxId } from "../payroll/professional-tax.js";
import { salaryTdsId } from "../payroll/salary-tds.js";
import { balanceSummary, listBalances } from "../leave/leave.service.js";
import attendanceRouter from "../attendance/attendance.routes.js";
import compOffRouter from "../leave/comp-off.routes.js";
import leaveRouter from "../leave/leave.routes.js";
import form16Router from "../payroll/form16.routes.js";
import meForm16Router from "../payroll/me-form16.routes.js";
import mePayslipRouter from "../payroll/me-payslip.routes.js";
import payrollEmployeeRouter from "../payroll/payroll-employee.routes.js";
import meClaimRouter from "../payroll/me-reimbursement.routes.js";
import claimRouter from "../payroll/reimbursement-claim.routes.js";
import { errorHandler } from "../../middleware/error.js";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import compensationRouter from "../payroll/employee-compensation.routes.js";
import workspaceRouter from "../organization/workspace.routes.js";
import employeesRouter from "./employees.routes.js";
import documentRouter from "./employee-documents.routes.js";
import identityRouter from "./identity-documents.routes.js";
import { dayBefore } from "./move.rules.js";
import { runDueMoves } from "./move.scheduler.js";
import { loadMoveCheck, moveEmployee, scheduleMove, type MoveInput } from "./move.service.js";

vi.mock("../attendance/attendance-day-engine.js", async (original) => {
  const actual = await original<typeof dayEngine>();
  return { ...actual, recomputeAttendanceRange: vi.fn(actual.recomputeAttendanceRange) };
});
vi.mock("../notifications/events/employee-move.js", () => ({
  notifyEmployeeMoved: vi.fn(),
  notifyScheduledMoveStopped: vi.fn(),
}));

const { storedKey } = vi.hoisted(() => ({
  storedKey: (key: string) => ({ stream: Readable.from([Buffer.from(key)]) }),
}));
vi.mock("../../lib/storage/create-blob-storage.js", async (original) => ({
  ...(await original<object>()),
  // The key names the entity the file is read from, so a test can check it.
  getBlobStorage: () => ({
    openObject: async (key: string) => storedKey(key),
    getObject: async (key: string) => Buffer.from(key),
  }),
  openStoredUpload: async (key: string) => storedKey(key),
}));
/** Signs a request in as the user of a membership. The rest of the real access check runs. */
vi.mock("../../middleware/auth.js", async (original) => ({
  ...(await original<object>()),
  requireAuth: async (req: AuthedRequest, _res: unknown, next: () => void) => {
    const member = await prisma.membership.findUniqueOrThrow({
      where: { id: String(req.headers["x-member"]) },
      include: { user: true },
    });
    req.headers["x-organization-id"] = member.organizationId;
    Object.assign(req, { user: member.user });
    next();
  },
}));

const suite = process.env.MOVE_DB_TEST === "1" ? describe : describe.skip;

const today = todayInTimeZone("Asia/Kolkata");
const addDays = (day: string, days: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const thisYear = Number(today.slice(0, 4));
/** The first of this month, so the move is never in the future. */
const first = `${today.slice(0, 7)}-01`;

const makeLeaveType = async (
  entity: { id: string; designationId: string },
  name: string,
  days: number,
  extra: { compOff?: boolean; resetIntervalDays?: number } = {},
) => {
  const type = await prisma.leaveType.create({
    data: {
      organizationId: entity.id,
      name,
      nameKey: name.toLowerCase(),
      code: name.slice(0, 8).toUpperCase(),
      annualAllowance: days,
      ...extra,
    },
  });
  if (days > 0) {
    await prisma.leaveAllowanceOverride.create({
      data: {
        organizationId: entity.id,
        leaveTypeId: type.id,
        scopeKind: "job-title",
        scopeId: entity.designationId,
        days,
      },
    });
  }
  return type;
};

const makeEntity = async (name: string) => {
  const key = `${name}-${randomUUID().slice(0, 8)}`;
  const org = await prisma.organization.create({
    data: { name: key, slug: key.toLowerCase(), subdomain: key.toLowerCase() },
  });
  await prisma.orgRole.create({
    data: {
      organizationId: org.id,
      slug: "org_admin",
      name: "Entity Admin",
      permissions: { create: { permission: "roles.manage" } },
    },
  });
  const department = await prisma.department.create({
    data: { organizationId: org.id, name: "Design", nameKey: "design" },
  });
  const designation = await prisma.designation.create({
    data: {
      organizationId: org.id,
      departmentId: department.id,
      name: "Designer",
      nameKey: "designer",
      parentKey: `department:${department.id}`,
    },
  });
  const shift = await prisma.shiftType.create({
    data: {
      organizationId: org.id,
      name: "Day",
      nameKey: "day",
      code: "DAY",
      startTime: "09:00",
      endTime: "18:00",
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    },
  });
  await prisma.employeeType.create({
    data: { organizationId: org.id, name: "Full-Time", defaultShiftTypeId: shift.id },
  });
  const admin = await prisma.membership.create({
    data: {
      organization: { connect: { id: org.id } },
      roleSlug: "org_admin",
      isEmployed: false,
      user: {
        create: { email: `admin-${key}@example.test`, firstName: "Admin", lastName: name },
      },
    },
  });
  const owner = { id: org.id, designationId: designation.id };
  return {
    id: org.id,
    name: key,
    adminUserId: admin.userId,
    adminId: admin.id,
    departmentId: department.id,
    designationId: designation.id,
    shiftTypeId: shift.id,
    casual: await makeLeaveType(owner, "Casual leave", 12),
    compOff: await makeLeaveType(owner, "Comp off", 0, { compOff: true }),
  };
};
type Entity = Awaited<ReturnType<typeof makeEntity>>;

const makePerson = (entity: Entity, joinedOn = `${thisYear - 2}-01-10`) =>
  prisma.membership.create({
    data: {
      organization: { connect: { id: entity.id } },
      user: {
        create: { email: `${randomUUID()}@example.test`, firstName: "Bargo", lastName: "Demo" },
      },
      roleSlug: "member",
      employmentType: "Full-Time",
      employeeNumber: `E-${randomUUID().slice(0, 6)}`,
      department: { connect: { id: entity.departmentId } },
      designation: { connect: { id: entity.designationId } },
      shiftType: { connect: { id: entity.shiftTypeId } },
      joinedOn: toDate(joinedOn),
      profile: { create: { taxIdentifier: "ABCDE1234F", uan: "100200300400", pfNumber: "PF/A/1" } },
    },
  });

const inputFor = (
  from: Entity,
  to: Entity,
  membershipId: string,
  effectiveOn: string,
  extra: Partial<MoveInput> = {},
): MoveInput => ({
  organizationId: from.id,
  membershipId,
  toOrganizationId: to.id,
  effectiveOn,
  departmentId: to.departmentId,
  designationId: to.designationId,
  reportsToMembershipId: null,
  shiftTypeId: to.shiftTypeId,
  employeeNumber: null,
  leave: [
    { leaveTypeId: from.casual.id, toLeaveTypeId: to.casual.id },
    { leaveTypeId: from.compOff.id, toLeaveTypeId: to.compOff.id },
  ],
  actor: { userId: from.adminUserId, membershipId: from.adminId, name: "Admin A" },
  ...extra,
});

const balance = async (
  entity: Entity,
  membershipId: string,
  leaveType: Entity["casual"],
  date: string,
) =>
  Number(
    (await balanceSummary(prisma, { organizationId: entity.id, membershipId, leaveType, date }))
      .balance,
  );

const approvedLeave = async (
  entity: Entity,
  membershipId: string,
  leaveType: Entity["casual"],
  startDate: string,
  endDate: string,
  dayCount: string,
) => {
  const row = await prisma.leaveRequest.create({
    data: {
      organizationId: entity.id,
      membershipId,
      leaveTypeId: leaveType.id,
      startDate: toDate(startDate),
      endDate: toDate(endDate),
      dayCount,
      status: "approved",
      balanceAtSubmit: "12.00",
      approvedAt: new Date(),
    },
  });
  await prisma.leaveBalanceLedger.create({
    data: {
      organizationId: entity.id,
      membershipId,
      leaveTypeId: leaveType.id,
      amount: `-${dayCount}`,
      entryType: "request_debit",
      sourceType: "leave_request",
      sourceId: row.id,
      effectiveFrom: toDate(startDate),
      effectiveTo: toDate(endDate),
    },
  });
  return row;
};

/** Basic pay, TDS (India), and a Professional Tax of 300 a month, so the yearly limit is reached. */
const withPayroll = async (entity: Entity, tax: { state?: string; amount?: number } = {}) => {
  const component = (id: string, name: string, componentType: string, extra: object = {}) =>
    prisma.salaryComponent.create({
      data: {
        id,
        entityId: entity.id,
        name,
        nameKey: name.toLowerCase(),
        componentType,
        calculationMethod: "manual",
        ...extra,
      },
    });
  const basic = await component(randomUUID(), "Basic", "earning");
  await component(salaryTdsId(entity.id), "TDS (India)", "deduction");
  await component(professionalTaxId(entity.id), "Professional Tax (India)", "deduction", {
    appliesIn: "payroll",
    tdsSettings: { slabs: [{ upTo: null, amount: tax.amount ?? 300 }], state: tax.state ?? null },
  });
  const template = await prisma.salaryTemplate.create({
    data: {
      entityId: entity.id,
      name: "Staff",
      nameKey: "staff",
      status: "active",
      currency: "INR",
    },
  });
  return { ...entity, basicId: basic.id, templateId: template.id };
};
type PayingEntity = Awaited<ReturnType<typeof withPayroll>>;

const assignSalary = (
  entity: PayingEntity,
  membershipId: string,
  monthly: number,
  effectiveFrom: string,
) =>
  prisma.employeeCompensation.create({
    data: {
      entityId: entity.id,
      membershipId,
      templateId: entity.templateId,
      templateNameSnapshot: "Staff",
      templateSnapshot: {},
      annualCtc: monthly * 12,
      currency: "INR",
      effectiveFrom: toDate(effectiveFrom),
      status: "current",
      createdByUserId: entity.adminUserId,
      lines: {
        create: {
          componentId: entity.basicId,
          componentNameSnapshot: "Basic",
          componentType: "earning",
          calculationMethod: "manual",
          annualAmount: monthly * 12,
          taxable: true,
        },
      },
    },
  });

const draftMonth = (entity: Entity, year: number, month: number) =>
  prisma.$transaction(
    async (tx) => {
      const period = payrollPeriod(year, month);
      const run =
        (await tx.payrollRun.findFirst({
          where: { entityId: entity.id, periodYear: year, periodMonth: month },
        })) ??
        (await tx.payrollRun.create({
          data: {
            entityId: entity.id,
            periodYear: year,
            periodMonth: month,
            periodStart: toDate(period.start),
            periodEnd: toDate(period.end),
            currency: "INR",
            excluded: [],
            calculatedAt: new Date(),
            createdByUserId: entity.adminUserId,
          },
        }));
      await calculateRun(tx, run, { actorUserId: entity.adminUserId });
      return run;
    },
    { timeout: 30_000 },
  );

const payMonth = async (entity: Entity, year: number, month: number) => {
  const run = await draftMonth(entity, year, month);
  const drafts = await prisma.payslip.findMany({ where: { runId: run.id, status: "draft" } });
  const payslipIds = drafts.map((slip) => slip.id);
  await prisma.$transaction(
    async (tx) => {
      for (const action of ["finalize", "publish"] as const) {
        await applyPayslipAction(tx, run, { action, payslipIds, actorUserId: entity.adminUserId });
      }
    },
    { timeout: 30_000 },
  );
  return run;
};

const slipOf = (membershipId: string, year: number, month: number) =>
  prisma.payslip.findFirstOrThrow({
    where: { membershipId, run: { periodYear: year, periodMonth: month } },
    include: { items: true, adjustments: true },
  });
const codes = (slip: { notes: unknown }) =>
  (slip.notes as Array<{ code: string; message: string }>).map((note) => note.code);

suite("payroll across a move", { timeout: 60_000 }, () => {
  let a: PayingEntity;
  let b: PayingEntity;
  beforeEach(async () => {
    [a, b] = await Promise.all([
      makeEntity("PayA").then((entity) => withPayroll(entity, { state: "TS" })),
      makeEntity("PayB").then((entity) => withPayroll(entity, { state: "TS" })),
    ]);
  }, 60_000);

  const deducted = async (userId: string, componentIds: string[]) =>
    (
      await prisma.payslipItem.findMany({
        where: { componentId: { in: componentIds }, payslip: { membership: { userId } } },
      })
    ).reduce((total, item) => total + Number(item.amount), 0);

  it("pays, taxes and repeats as if there had been one entity", async () => {
    const [mover, stayer] = [await makePerson(a), await makePerson(a)];
    for (const person of [mover, stayer]) {
      await assignSalary(a, person.id, 200_000, "2024-01-01");
      await prisma.payrollRecurringAdjustment.create({
        data: {
          entityId: a.id,
          membershipId: person.id,
          kind: "deduction",
          label: "Laptop",
          amount: 1_000,
          totalMonths: 6,
          startsFrom: "2026-07",
          createdByUserId: a.adminUserId,
        },
      });
    }
    for (const month of [4, 5, 6, 7]) await payMonth(a, 2026, month);
    const runs = await prisma.payrollRun.findMany({ where: { entityId: a.id } });
    const issued = () =>
      prisma.payslip.findMany({
        where: { entityId: a.id, runId: { in: runs.map((run) => run.id) } },
        include: { items: true, adjustments: true },
        orderBy: { id: "asc" },
      });
    const totals = () =>
      prisma.payslip.groupBy({
        by: ["runId", "status"],
        where: { runId: { in: runs.map((run) => run.id) } },
        _count: true,
        _sum: { grossEarnings: true, totalDeductions: true, netPay: true },
        orderBy: { runId: "asc" },
      });
    const [slipsBefore, totalsBefore] = [await issued(), await totals()];

    const moved = await moveEmployee(inputFor(a, b, mover.id, "2026-09-01"));
    const inB = moved.toMembershipId;
    await assignSalary(b, inB, 200_000, "2026-09-01");

    await draftMonth(b, 2026, 9);
    const waiting = await slipOf(inB, 2026, 9);
    expect(codes(waiting)).toContain("tds_previous_entity_pending");
    expect(JSON.stringify(waiting.notes)).toContain(`August 2026 from ${a.name}`);

    // A's last month is an ordinary payslip with one instalment, not a final settlement.
    await payMonth(a, 2026, 8);
    const last = await slipOf(mover.id, 2026, 8);
    expect(last.employee).toMatchObject({ lastWorkingDay: "2026-08-31", moved: true });
    expect(last.adjustments).toMatchObject([{ label: "Laptop", instalment: 2, instalments: 1 }]);
    expect(
      await loadPayslipDetail({ id: last.id }, { organizationId: a.id, self: false, reveal: true }),
    ).toMatchObject({ finalSettlement: false });

    for (const month of [9, 10, 11, 12]) {
      await payMonth(a, 2026, month);
      await payMonth(b, 2026, month);
    }
    for (const month of [1, 2, 3]) {
      await payMonth(a, 2027, month);
      await payMonth(b, 2027, month);
    }
    expect(codes(await slipOf(inB, 2026, 9))).not.toContain("tds_previous_entity_pending");

    const tds = [salaryTdsId(a.id), salaryTdsId(b.id)];
    const yearTax = await deducted(stayer.userId, tds);
    expect(yearTax).toBeGreaterThan(0);
    expect(await deducted(mover.userId, tds)).toBe(yearTax);
    const pt = [professionalTaxId(a.id), professionalTaxId(b.id)];
    expect(await deducted(mover.userId, pt)).toBe(2_500);

    const laptop = await prisma.payslipAdjustment.findMany({
      where: { label: "Laptop", payslip: { membership: { userId: mover.userId } } },
      include: { payslip: { select: { entityId: true } } },
    });
    expect(laptop.filter((line) => line.payslip.entityId === a.id)).toHaveLength(2);
    expect(laptop.filter((line) => line.payslip.entityId === b.id)).toHaveLength(4);

    // Nothing A had issued changed.
    expect(await issued()).toEqual(slipsBefore);
    expect(await totals()).toEqual(totalsBefore);

    // The employee's list in B has A's payslips next to B's; A never lists B's.
    const earlier = await loadEarlierEmployment(prisma, b.id, inB);
    const list = (organizationId: string, id: string, history: typeof earlier) =>
      prisma.payslip.findMany({ where: personPayslips(organizationId, id, history) });
    const seenInB = await list(b.id, inB, earlier);
    expect(seenInB.filter((slip) => slip.entityId === a.id)).toHaveLength(5);
    expect(seenInB.filter((slip) => slip.entityId === b.id)).toHaveLength(7);
    const seenInA = await list(a.id, mover.id, await loadEarlierEmployment(prisma, a.id, mover.id));
    expect(new Set(seenInA.map((slip) => slip.entityId))).toEqual(new Set([a.id]));
    // Knowing the id of someone else's payslip in A is not enough.
    const other = await slipOf(stayer.id, 2026, 5);
    expect(
      await loadPayslipDetail(
        { id: other.id },
        {
          organizationId: b.id,
          self: false,
          reveal: true,
          person: { membershipId: inB, earlier },
        },
      ),
    ).toBeNull();
  });

  it.each([
    ["the same state", "TS", "TS", 100, false],
    ["different states", "TS", "KA", 300, false],
    ["a state missing", undefined, "TS", 300, true],
  ])("counts A's Professional Tax in B with %s", async (_, stateA, stateB, taken, noted) => {
    const [from, to] = await Promise.all([
      makeEntity("PtA").then((entity) => withPayroll(entity, { state: stateA, amount: 2_400 })),
      makeEntity("PtB").then((entity) => withPayroll(entity, { state: stateB })),
    ]);
    const person = await makePerson(from);
    await assignSalary(from, person.id, 50_000, "2024-01-01");
    await payMonth(from, 2026, 8);
    const { toMembershipId } = await moveEmployee(inputFor(from, to, person.id, "2026-09-01"));
    await assignSalary(to, toMembershipId, 50_000, "2026-09-01");
    await draftMonth(to, 2026, 9);
    const slip = await slipOf(toMembershipId, 2026, 9);
    const tax = slip.items.find((item) => item.componentId === professionalTaxId(to.id));
    expect(Number(tax?.amount)).toBe(taken);
    expect(codes(slip).includes("professional_tax_state_missing")).toBe(noted);
  });

  it.each(["the state is saved", "Finance types in an amount"])(
    "does not finalize with a Professional Tax state missing until %s",
    async (settledBy) => {
      const [from, to] = await Promise.all([
        makeEntity("PtA").then((entity) => withPayroll(entity, { amount: 2_400 })),
        makeEntity("PtB").then((entity) => withPayroll(entity, { state: "TS" })),
      ]);
      const person = await makePerson(from);
      await assignSalary(from, person.id, 50_000, "2024-01-01");
      await payMonth(from, 2026, 8);
      const { toMembershipId } = await moveEmployee(inputFor(from, to, person.id, "2026-09-01"));
      await assignSalary(to, toMembershipId, 50_000, "2026-09-01");
      const run = await draftMonth(to, 2026, 9);
      const { id } = await slipOf(toMembershipId, 2026, 9);
      const finalize = () =>
        prisma.$transaction(
          (tx) =>
            applyPayslipAction(tx, run, {
              action: "finalize",
              payslipIds: [id],
              actorUserId: to.adminUserId,
            }),
          { timeout: 30_000 },
        );

      await expect(finalize()).rejects.toMatchObject({ status: 409 });
      expect((await slipOf(toMembershipId, 2026, 9)).status).toBe("draft");

      if (settledBy === "the state is saved") {
        await prisma.salaryComponent.update({
          where: { id: professionalTaxId(from.id) },
          data: { tdsSettings: { slabs: [{ upTo: null, amount: 2_400 }], state: "TS" } },
        });
      } else {
        await prisma.payslipAdjustment.create({
          data: {
            payslipId: id,
            kind: "deduction",
            label: "Professional Tax",
            amount: 100,
            taxable: false,
            createdByUserId: to.adminUserId,
          },
        });
      }
      await finalize();
      const settled = await slipOf(toMembershipId, 2026, 9);
      expect(settled.status).toBe("finalized");
      const taken = settled.items.filter((item) => item.label === "Professional Tax");
      expect(taken.map((item) => Number(item.amount))).toEqual([100]);
    },
  );

  it.each([
    ["the 1st", "2026-09-01", 0, 30],
    ["mid-month", "2026-09-15", 14, 16],
    ["the last day", "2026-09-30", 29, 1],
  ])("splits the month when they move on %s", async (_, effectiveOn, daysInA, daysInB) => {
    const person = await makePerson(a);
    await assignSalary(a, person.id, 30_000, "2024-01-01");
    const { toMembershipId } = await moveEmployee(inputFor(a, b, person.id, effectiveOn));
    await assignSalary(b, toMembershipId, 30_000, effectiveOn);
    await payMonth(a, 2026, 9);
    await payMonth(b, 2026, 9);
    const paid = await prisma.payslip.findMany({
      where: { membership: { userId: person.userId } },
      include: { items: true },
    });
    const days = (entityId: string) =>
      Number(paid.find((slip) => slip.entityId === entityId)?.paidDays ?? 0);
    expect([days(a.id), days(b.id)]).toEqual([daysInA, daysInB]);
    expect(paid.reduce((total, slip) => total + Number(slip.grossEarnings), 0)).toBe(30_000);
    if (daysInA > 0) {
      // A's part of the same month already counts in B's tax working.
      const inB = paid.find((slip) => slip.entityId === b.id)!;
      expect(inB.tds).toMatchObject({ paidIncome: daysInA * 1_000 });
    }
  });

  it("blocks when arrears are owed and the last month is settled", async () => {
    const person = await makePerson(a);
    await assignSalary(a, person.id, 30_000, "2024-01-01");
    await payMonth(a, 2026, 8);
    const target = {
      organizationId: a.id,
      membershipId: person.id,
      toOrganizationId: b.id,
      effectiveOn: "2026-09-01",
    };
    expect((await loadMoveCheck(target)).blockers).toEqual([]);
    await prisma.employeeCompensation.updateMany({
      where: { membershipId: person.id },
      data: { effectiveTo: toDate("2026-07-31"), status: "historical" },
    });
    await assignSalary(a, person.id, 40_000, "2026-08-01");
    expect((await loadMoveCheck(target)).blockers.map((row) => row.id)).toEqual(["arrears"]);
  });
});

suite("reading an earlier entity's records", { timeout: 60_000 }, () => {
  const BEFORE = "2026-05-10";
  const AFTER = "2026-06-10";
  const app = express();
  app.use(requireAuth);
  app.use("/leave/comp-off", compOffRouter);
  app.use("/leave", leaveRouter);
  app.use("/attendance", attendanceRouter);
  app.use("/claims", claimRouter);
  app.use("/me/claims", meClaimRouter);
  app.use("/form16", form16Router);
  app.use("/me/form16", meForm16Router);
  app.use("/payroll", payrollEmployeeRouter);
  app.use("/me/payslips", mePayslipRouter);
  app.use("/workspace", workspaceRouter);
  app.use("/employees", express.json(), employeesRouter);
  app.use("/compensations", compensationRouter);
  app.use("/people/:userId/documents", documentRouter);
  app.use("/people/:userId/identity", identityRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  afterAll(() => server.close());

  const SELF = [
    "space.view",
    "documents.read",
    "form16.self.view",
    "reimbursement.self.view",
    "payslip.self.view",
  ];
  const REVIEW = [
    "leave.view",
    "leave.approve",
    "attendance.view",
    "attendance.export",
    "reimbursement.claims.review",
    "form16.view",
    "payroll.view",
    "people.read",
    "people.edit",
    "people.reveal_sensitive",
    "compensation.assign",
  ];
  const allow = async (entity: Entity) => {
    await prisma.organizationModule.createMany({
      data: ["reimbursements", "payroll"].map((moduleId) => ({
        organizationId: entity.id,
        moduleId,
        enabled: true,
      })),
    });
    const admin = await prisma.orgRole.findFirstOrThrow({ where: { organizationId: entity.id } });
    await prisma.orgRole.update({
      where: { id: admin.id },
      data: {
        permissions: { create: [...SELF, ...REVIEW].map((permission) => ({ permission })) },
      },
    });
    await prisma.orgRole.create({
      data: {
        organizationId: entity.id,
        slug: "member",
        name: "Member",
        permissions: { create: SELF.map((permission) => ({ permission })) },
      },
    });
  };
  const get = async (memberId: string, path: string, body?: object, method = "POST") => {
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
      headers: { "x-member": memberId, "content-type": "application/json" },
      ...(body ? { method, body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, text, data: text.startsWith("{") ? JSON.parse(text).data : null };
  };

  /** One record of each kind on a day, with a file where the kind has one. */
  const makeRecords = async (entity: Entity, membershipId: string, day: string, year: string) => {
    const own = { organizationId: entity.id, membershipId };
    const file = { fileName: "a.pdf", mimeType: "application/pdf", fileSize: 1 };
    const createdAt = toDate(day);
    const category = await prisma.reimbursementCategory.create({
      data: { entityId: entity.id, name: `Travel ${day}`, nameKey: randomUUID() },
    });
    const [leave, compOff, attendance, claim, document, taxForm] = await Promise.all([
      approvedLeave(entity, membershipId, entity.casual, day, day, "1.00"),
      prisma.compOffRequest.create({
        data: {
          ...own,
          leaveTypeId: entity.compOff.id,
          workDate: toDate(day),
          dayPortion: "full",
          amount: "1.00",
          reason: "Release",
          status: "approved",
          liveKey: randomUUID(),
        },
      }),
      prisma.attendanceRecord.create({ data: { ...own, workDate: toDate(day) } }),
      prisma.reimbursementClaim.create({
        data: {
          entityId: entity.id,
          membershipId,
          categoryId: category.id,
          status: "paid",
          expenseDate: toDate(day),
          description: "Taxi",
          currency: "INR",
          amountClaimed: 100,
          receiptStorageKey: "r.pdf",
          receiptFileName: "r.pdf",
          attachments: { create: { ...file, storageKey: "x.pdf" } },
        },
        include: { attachments: true },
      }),
      prisma.employeeDocument.create({
        data: { ...own, ...file, title: "Offer", storageKey: "d.pdf", createdAt },
      }),
      prisma.taxDocument.create({
        data: {
          ...own,
          documentType: "form16_combined",
          financialYear: year,
          version: 1,
          status: "published",
          slotKey: randomUUID(),
          fileName: "f.pdf",
          storageKey: "f.pdf",
          fileSize: 1,
          publishedAt: createdAt,
        },
      }),
    ]);
    const identity = await prisma.employeeIdentityDocument.create({
      data: { ...own, documentType: "pan", documentId: document.id, createdAt },
    });
    const [periodYear, periodMonth] = day.split("-").map(Number) as [number, number];
    const period = payrollPeriod(periodYear, periodMonth);
    const run = await prisma.payrollRun.upsert({
      where: {
        entityId_periodYear_periodMonth: { entityId: entity.id, periodYear, periodMonth },
      },
      update: {},
      create: {
        entityId: entity.id,
        periodYear,
        periodMonth,
        periodStart: toDate(period.start),
        periodEnd: toDate(period.end),
        currency: "INR",
        excluded: [],
        calculatedAt: createdAt,
        createdByUserId: entity.adminUserId,
      },
    });
    const payslip = await prisma.payslip.create({
      data: {
        runId: run.id,
        entityId: entity.id,
        membershipId,
        status: "published",
        currency: "INR",
        daysInPeriod: 30,
        employedDays: 30,
        unpaidLeaveDays: 0,
        paidDays: 30,
        monthlyCtc: 1_000,
        grossEarnings: 1_000,
        totalDeductions: 0,
        reimbursementTotal: 0,
        employerContributions: 0,
        lopAmount: 0,
        netPay: 1_000,
        employee: { name: "Asha Rao", employeeNumber: "A1" },
        notes: [],
        calculatedAt: createdAt,
        publishedAt: createdAt,
      },
    });
    const uploaded = await prisma.importedPayslip.create({
      data: { ...own, ...file, periodYear, periodMonth, storageKey: "p.pdf" },
    });
    return {
      leave,
      compOff,
      attendance,
      claim,
      document,
      taxForm,
      identity,
      payslip,
      uploaded,
    };
  };

  let a: Entity;
  let b: Entity;
  let mover: { inA: string; inB: string; userId: string };
  let stayer: Awaited<ReturnType<typeof makePerson>>;
  let past: Awaited<ReturnType<typeof makeRecords>>;
  let later: Awaited<ReturnType<typeof makeRecords>>;
  let others: Awaited<ReturnType<typeof makeRecords>>;
  let idProofs: string[];

  beforeAll(async () => {
    [a, b] = await Promise.all([makeEntity("HistA"), makeEntity("HistB")]);
    await Promise.all([allow(a), allow(b)]);
    const person = await makePerson(a);
    stayer = await makePerson(a);
    past = await makeRecords(a, person.id, BEFORE, "2025-26");
    others = await makeRecords(a, stayer.id, BEFORE, "2025-26");
    const proofs = await Promise.all(
      [
        { documentType: "identity_document", title: "Passport" },
        { documentType: "bank_statutory", title: "PAN" },
      ].map((proof) =>
        prisma.employeeDocument.create({
          data: {
            ...proof,
            organizationId: a.id,
            membershipId: person.id,
            fileName: "a.pdf",
            mimeType: "application/pdf",
            fileSize: 1,
            storageKey: "i.pdf",
            createdAt: toDate(BEFORE),
          },
        }),
      ),
    );
    idProofs = proofs.map((row) => row.id);
    const moved = await moveEmployee(inputFor(a, b, person.id, "2026-06-01"));
    mover = { inA: person.id, inB: moved.toMembershipId, userId: person.userId };
    // Planted in A after the move, as if the person had returned there: B must never see these.
    later = await makeRecords(a, person.id, AFTER, "2026-27");
    await prisma.taxDocument.update({
      where: { id: later.taxForm.id },
      data: { financialYear: "2027-28" },
    });
  }, 60_000);

  const ids = (rows: Array<{ id: string; fromEntity?: string | null }>) =>
    rows.map((row) => [row.id, row.fromEntity ?? null]);

  it("lists what came before the move, named, for the employee", async () => {
    const lists: Array<[string, string, string]> = [
      [mover.inB, "/leave/requests?mine=true", past.leave.id],
      [mover.inB, "/leave/comp-off/requests?mine=true", past.compOff.id],
      [mover.inB, "/attendance/me", past.attendance.id],
      [mover.inB, "/me/claims", past.claim.id],
      [mover.inB, "/workspace/me/profile/identity-documents", past.identity.id],
      [b.adminId, `/people/${mover.userId}/identity`, past.identity.id],
    ];
    const seen = await Promise.all(
      lists.map(async ([viewer, path, id]) => {
        const res = await get(viewer, path);
        const rows = (res.data ?? []) as Array<{ id: string; fromEntity?: string }>;
        // The move copied nothing else into B on these days, so other rows must be B's own.
        return [path, res.status, ids(rows.filter((row) => row.fromEntity)), [[id, a.name]]];
      }),
    );
    for (const [path, status, got, expected] of seen) {
      expect([path, status, got]).toEqual([path, 200, expected]);
    }
    const files = (await get(mover.inB, "/workspace/me/profile/documents")).data;
    expect(files.map((row: { id: string }) => row.id).toSorted()).toEqual(
      [past.document.id, ...idProofs].toSorted(),
    );
    const own = (await get(mover.inB, "/me/form16")).data.years;
    const forms = own.flatMap((year: { documents: [] }) => year.documents);
    expect(ids(forms)).toEqual([[past.taxForm.id, a.name]]);
    // They were not in B that year, so the page must not offer to request B's form.
    expect(own.map((year: { employedHere: boolean }) => year.employedHere)).toEqual([false]);
    const slips = (await get(mover.inB, "/me/payslips")).data.payslips;
    expect(ids(slips)).toEqual([[past.uploaded.id, a.name]]);
  });

  it("shows B's admins ID proofs from A, and none of its attendance, leave or other files", async () => {
    const read = async (admin: string, membershipId: string) => {
      const query = `membershipId=${membershipId}`;
      const day = `from=${BEFORE}&to=${BEFORE}`;
      const [leave, page, compOff, attendance, average, sheet, opened] = await Promise.all([
        get(admin, `/leave/requests?${query}`),
        get(admin, `/leave/requests?${query}&page=1`),
        get(admin, `/leave/comp-off/requests?${query}`),
        get(admin, `/attendance?${query}`),
        get(admin, `/attendance/average-hours?${query}&${day}`),
        get(admin, `/attendance/export?${query}&${day}`),
        get(admin, `/leave/requests/${past.leave.id}`),
      ]);
      const has = (rows: Array<{ id: string }>, id: string) => rows.some((row) => row.id === id);
      return {
        statuses: [leave, page, compOff, attendance, average, sheet].map((res) => res.status),
        lists: [
          has(leave.data, past.leave.id),
          has(page.data, past.leave.id),
          has(compOff.data, past.compOff.id),
          has(attendance.data, past.attendance.id),
          sheet.text.includes(BEFORE),
        ],
        opened: opened.status,
      };
    };
    const ok = Array(6).fill(200);
    expect(await read(b.adminId, mover.inB)).toEqual({
      statuses: ok,
      lists: Array(5).fill(false),
      opened: 404,
    });
    expect(await read(a.adminId, mover.inA)).toEqual({
      statuses: ok,
      lists: Array(5).fill(true),
      opened: 200,
    });

    const files = `/people/${mover.userId}/documents`;
    const listed = (await get(b.adminId, files)).data as Array<{ id: string }>;
    expect(listed.map((row) => row.id).toSorted()).toEqual(idProofs.toSorted());
    const download = async (id: string) => (await get(b.adminId, `${files}/${id}/download`)).status;
    expect(await Promise.all([past.document.id, ...idProofs].map(download))).toEqual([
      404, 200, 200,
    ]);
    const identity = (await get(b.adminId, `/people/${mover.userId}/identity`)).data;
    expect(ids(identity)).toEqual([[past.identity.id, a.name]]);
    const file = await get(
      b.adminId,
      `/people/${mover.userId}/identity/${past.identity.id}/download`,
    );
    expect([file.status, file.text.includes(a.id)]).toEqual([200, true]);
  });

  /** What an admin opens about someone's pay, under that person's membership in the admin's entity. */
  const payRecords = (owned: typeof past, membershipId: string) => [
    `/claims/${owned.claim.id}`,
    `/claims/${owned.claim.id}/receipt`,
    `/claims/${owned.claim.id}/receipts/${owned.claim.attachments[0]!.id}`,
    `/form16/documents/${owned.taxForm.id}/file`,
    `/payroll/${membershipId}/payslips/${owned.payslip.id}`,
    `/payroll/${membershipId}/payslips/${owned.payslip.id}/pdf`,
    `/payroll/${membershipId}/imported-payslips/${owned.uploaded.id}/pdf`,
    `/payroll/${membershipId}/payslips/bulk-download?from=2026-01&to=2026-12`,
  ];

  it("keeps A's payslips, claims and tax forms from B's admins, but not from A's", async () => {
    const lists = async (admin: string, membershipId: string) => {
      const [claims, forms, slips] = await Promise.all([
        get(admin, `/claims?membershipId=${membershipId}`),
        get(admin, `/form16/employees/${membershipId}?financialYear=2025-26`),
        get(admin, `/payroll/${membershipId}/payslips`),
      ]);
      return [claims.data, forms.data.documents, slips.data.payslips].map((rows) =>
        rows.map((row: { id: string }) => row.id),
      );
    };
    expect(await lists(b.adminId, mover.inB)).toEqual([[], [], []]);
    const inA = await lists(a.adminId, mover.inA);
    expect(inA[0]).toContain(past.claim.id);
    expect(inA[1]).toEqual([past.taxForm.id]);
    expect(inA[2]).toContain(past.uploaded.id);

    const open = async (admin: string, membershipId: string) =>
      Promise.all(
        payRecords(past, membershipId).map(async (path) => (await get(admin, path)).status),
      );
    expect(await open(b.adminId, mover.inB)).toEqual(Array(8).fill(404));
    // A's membership in the address is not a way in either.
    expect(await open(b.adminId, mover.inA)).toEqual(Array(8).fill(404));
    expect(await open(a.adminId, mover.inA)).toEqual(Array(8).fill(200));
  });

  const records = (owned: typeof past, userId: string) => [
    `/leave/requests/${owned.leave.id}`,
    `/people/${userId}/documents/${owned.document.id}/download`,
    `/people/${userId}/identity/${owned.identity.id}/download`,
  ];

  it("opens those records for the employee, who cannot approve them", async () => {
    const leave = await get(mover.inB, `/leave/requests/${past.leave.id}`);
    expect(leave.data).toMatchObject({ fromEntity: a.name, canApprove: false });
    const mine = await Promise.all(
      [
        `/me/claims/${past.claim.id}`,
        `/me/claims/${past.claim.id}/receipt`,
        `/me/claims/${past.claim.id}/receipts/${past.claim.attachments[0]!.id}`,
        `/me/form16/${past.taxForm.id}/file`,
        `/me/payslips/${past.payslip.id}`,
        `/me/payslips/${past.payslip.id}/pdf`,
        `/me/payslips/imported/${past.uploaded.id}/pdf`,
        `/workspace/me/profile/documents/${past.document.id}/download`,
      ].map((path) => get(mover.inB, path)),
    );
    expect(mine.map((res) => res.status)).toEqual(Array(8).fill(200));
  });

  it("refuses records after the move, and those of people who never moved", async () => {
    const paths = [
      ...records(later, mover.userId),
      ...records(others, mover.userId),
      ...records(others, stayer.userId),
      ...payRecords(later, mover.inB),
      ...payRecords(others, mover.inB),
    ];
    const opened = await Promise.all(paths.map((path) => get(b.adminId, path)));
    expect(paths.filter((_, index) => opened[index]!.status !== 404)).toEqual([]);
    const asMover = await Promise.all(
      [others, later].flatMap((row) =>
        [
          `/leave/requests/${row.leave.id}`,
          `/me/claims/${row.claim.id}`,
          `/me/claims/${row.claim.id}/receipt`,
          `/me/form16/${row.taxForm.id}/file`,
          `/me/payslips/${row.payslip.id}`,
          `/me/payslips/imported/${row.uploaded.id}/pdf`,
          `/workspace/me/profile/documents/${row.document.id}/download`,
        ].map((path) => get(mover.inB, path)),
      ),
    );
    expect(new Set(asMover.map((res) => res.status))).toEqual(new Set([404]));
    // Naming A's membership in the query is not a way in either.
    for (const memberId of [mover.inA, stayer.id]) {
      for (const list of [
        "/leave/requests",
        "/leave/comp-off/requests",
        "/attendance",
        "/claims",
      ]) {
        expect((await get(b.adminId, `${list}?membershipId=${memberId}`)).data ?? []).toEqual([]);
      }
    }
  });

  it("tells A where they went, and nothing about B", async () => {
    const inA = (await get(a.adminId, `/employees/${mover.userId}`)).data;
    expect(inA.movedTo).toEqual({ entity: b.name, effectiveOn: "2026-06-01" });
    const inB = (await get(b.adminId, `/employees/${mover.userId}`)).data;
    expect(inB.movedTo).toBeNull();
    const roster = (await get(a.adminId, "/employees?roster=offboarded")).data;
    expect(
      roster.members.map((row: { id: string; movedTo: unknown }) => [row.id, row.movedTo]),
    ).toEqual([[mover.userId, inA.movedTo]]);
  });

  it("keeps both old IDs when two people change the same ID at once", async () => {
    const person = await makePerson(a);
    const old = person.employeeNumber!;
    const wanted = [0, 1].map(() => `N-${randomUUID().slice(0, 6)}`);
    let edits: Array<ReturnType<typeof get>> = [];
    // Held until both edits have read the old ID and wait to write.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM hrms_ce_memberships WHERE id = ${person.id} FOR UPDATE`;
        edits = wanted.map((employeeNumber) =>
          get(a.adminId, `/employees/${person.userId}`, { employeeNumber }, "PATCH"),
        );
        await new Promise((resolve) => setTimeout(resolve, 2_000));
      },
      { timeout: 10_000 },
    );
    expect((await Promise.all(edits)).map((res) => res.status)).toEqual([200, 200]);
    const now = (await prisma.membership.findUniqueOrThrow({ where: { id: person.id } }))
      .employeeNumber!;
    const replaced = wanted.find((number) => number !== now)!;
    expect(wanted).toContain(now);
    for (const number of [old, replaced]) {
      expect(await employeeNumberTaken(prisma, a.id, number, null)).toBe(true);
    }
  });

  it("refuses an ID that someone else took and gave up while the edit waited", async () => {
    const [first, second] = [await makePerson(a), await makePerson(a)];
    const wanted = `N-${randomUUID().slice(0, 6)}`;
    let edit: ReturnType<typeof get> | undefined;
    // Held until the second person's edit has found the ID free and waits to write.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM hrms_ce_memberships WHERE id = ${second.id} FOR UPDATE`;
        edit = get(a.adminId, `/employees/${second.userId}`, { employeeNumber: wanted }, "PATCH");
        await new Promise((resolve) => setTimeout(resolve, 2_000));
        for (const employeeNumber of [wanted, `N-${randomUUID().slice(0, 6)}`]) {
          const res = await get(
            a.adminId,
            `/employees/${first.userId}`,
            { employeeNumber },
            "PATCH",
          );
          expect(res.status).toBe(200);
        }
      },
      { timeout: 20_000 },
    );
    expect((await edit!).status).toBe(409);
    expect(await prisma.membership.findUnique({ where: { id: second.id } })).toMatchObject({
      employeeNumber: second.employeeNumber,
    });
    expect(await employeeNumberTaken(prisma, a.id, wanted, first.id)).toBe(false);
  });

  it("does not make them active again in A while they work in B", async () => {
    const res = await get(a.adminId, `/employees/${mover.userId}/reactivate`, {
      rejoinedOn: "2026-06-20",
    });
    expect(res.status).toBe(409);
    expect(res.text).toContain("Move them back");
  });

  it("starts the first salary in B on the first day there, without what A paid", async () => {
    const paying = await withPayroll(a);
    await assignSalary(paying, mover.inA, 50_000, "2026-01-01");
    const path = "/compensations/moved-here?membershipId=";
    expect((await get(b.adminId, path + mover.inB)).data).toEqual({
      fromEntity: a.name,
      firstDay: "2026-06-01",
    });
    expect((await get(b.adminId, path + stayer.id)).status).toBe(404);
    expect((await get(b.adminId, path + mover.inA)).status).toBe(404);
    expect((await get(b.adminId, path + b.adminId)).data).toBeNull();
  });

  it("does not show B's records in A", async () => {
    const inB = await makeRecords(b, mover.inB, "2026-07-10", "2025-26");
    const opened = await Promise.all(
      [...records(inB, mover.userId), ...payRecords(inB, mover.inA).slice(0, -1)].map((path) =>
        get(a.adminId, path),
      ),
    );
    expect(new Set(opened.map((res) => res.status))).toEqual(new Set([404]));
    const listed = await get(a.adminId, `/leave/requests?membershipId=${mover.inA}`);
    expect(listed.data.map((row: { id: string }) => row.id)).not.toContain(inB.leave.id);
  });
});

suite("moving an employee between entities", { timeout: 60_000 }, () => {
  let a: Entity;
  let b: Entity;
  let c: Entity;
  beforeEach(async () => {
    [a, b, c] = [await makeEntity("A"), await makeEntity("B"), await makeEntity("C")];
  }, 60_000);

  const blockersOf = async (membershipId: string, effectiveOn = first, to = b) =>
    (
      await loadMoveCheck({
        organizationId: a.id,
        membershipId,
        toOrganizationId: to.id,
        effectiveOn,
      })
    ).blockers.map((row) => row.id);

  it("closes A the day before, opens B with the profile, and keeps the PF number out", async () => {
    const person = await makePerson(a);
    const field = (organizationId: string, label: string) =>
      prisma.employeeCustomFieldDefinition.create({
        data: { organizationId, fieldKey: randomUUID().slice(0, 12), label, fieldType: "text" },
      });
    const [size, targetSize] = [
      await field(a.id, "T-shirt size"),
      await field(b.id, "T-shirt size"),
    ];
    await prisma.employeeCustomFieldValue.create({
      data: { membershipId: person.id, definitionId: size.id, value: "M" },
    });

    const check = await loadMoveCheck({
      organizationId: a.id,
      membershipId: person.id,
      toOrganizationId: b.id,
      effectiveOn: first,
    });
    expect(check).toMatchObject({ canMove: true, blockers: [], lastDay: dayBefore(first) });
    expect(check.leave.find((row) => row.name === "Casual leave")).toMatchObject({
      suggestedLeaveTypeId: b.casual.id,
    });

    const moved = await moveEmployee(inputFor(a, b, person.id, first));
    const old = await prisma.membership.findUniqueOrThrow({ where: { id: person.id } });
    expect(old.employmentStatus).toBe("exited");
    expect(old.lastWorkingDay).toEqual(toDate(dayBefore(first)));
    const now = await prisma.membership.findUniqueOrThrow({
      where: { id: moved.toMembershipId },
      include: { profile: true, customFieldValues: true },
    });
    expect(now).toMatchObject({
      organizationId: b.id,
      userId: person.userId,
      roleSlug: "member",
      employmentStatus: "active",
      joinedOn: person.joinedOn,
      rejoinedOn: toDate(first),
      departmentId: b.departmentId,
    });
    expect(now.profile).toMatchObject({ taxIdentifier: "ABCDE1234F", uan: "100200300400" });
    expect(now.profile!.pfNumber).toBeNull();
    expect(now.customFieldValues).toMatchObject([{ definitionId: targetSize.id, value: "M" }]);

    const audits = await prisma.auditLog.findMany({
      where: { action: "EMPLOYEE_MOVED", resourceId: { in: [person.id, now.id] } },
    });
    expect(audits.map((row) => row.organizationId).sort()).toEqual([a.id, b.id].sort());
    expect(JSON.stringify(audits.map((row) => ({ ...row, id: null })))).not.toMatch(
      /ABCDE1234F|100200300400/,
    );
  });

  it("starts B with the days carried, never those plus B's allowance", async () => {
    const person = await makePerson(a);
    const used = addDays(first, -5);
    await approvedLeave(a, person.id, a.casual, used, addDays(used, 1), "2.00");
    const left = await balance(a, person.id, a.casual, dayBefore(first));
    expect(left).toBeGreaterThan(0);
    const moved = await moveEmployee(inputFor(a, b, person.id, first));
    expect(await balance(b, moved.toMembershipId, b.casual, first)).toBe(left);
    expect(await balance(a, person.id, a.casual, dayBefore(first))).toBe(0);
  });

  it("starts B at its own yearly days on a reset, and still takes booked leave off", async () => {
    const person = await makePerson(a);
    const used = addDays(first, -5);
    await approvedLeave(a, person.id, a.casual, used, addDays(used, 1), "2.00");
    const booked = addDays(first, 2);
    await approvedLeave(a, person.id, a.casual, booked, booked, "1.00");
    const reset = { leaveMode: "reset" as const };
    await expect(
      moveEmployee(inputFor(a, b, person.id, first, { ...reset, leave: [] })),
    ).rejects.toMatchObject({ message: expect.stringMatching(/Casual leave/) });
    const moved = await moveEmployee(inputFor(a, b, person.id, first, reset));
    expect(await balance(b, moved.toMembershipId, b.casual, first)).toBe(11);
  });

  it("needs no match for an old balance on a reset, and keeps earned comp off", async () => {
    const person = await makePerson(a);
    await prisma.compOffCredit.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        leaveTypeId: a.compOff.id,
        sourceWorkDate: toDate(addDays(first, -10)),
        amount: "1.00",
        expiresOn: toDate(addDays(today, 60)),
        creditedById: a.adminUserId,
      },
    });
    await prisma.leaveBalanceLedger.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        leaveTypeId: a.compOff.id,
        amount: "1.00",
        entryType: "comp_off",
        sourceType: "comp_off",
        sourceId: randomUUID(),
        effectiveFrom: toDate(addDays(first, -10)),
      },
    });
    const moved = await moveEmployee(
      inputFor(a, b, person.id, first, {
        leaveMode: "reset",
        leave: [{ leaveTypeId: a.compOff.id, toLeaveTypeId: b.compOff.id }],
      }),
    );
    expect(await balance(b, moved.toMembershipId, b.casual, first)).toBe(12);
    expect(await balance(b, moved.toMembershipId, b.compOff, first)).toBe(1);
  });

  it("never gives anyone an ID that someone else in the entity had", async () => {
    const start = addDays(today, -40);
    const person = await makePerson(a);
    const old = person.employeeNumber!;
    const out = await moveEmployee(
      inputFor(a, b, person.id, start, { employeeNumber: `N-${randomUUID().slice(0, 6)}` }),
    );
    // They come back under the new number, so the one they had here is free of any current holder.
    const back = await moveEmployee(inputFor(b, a, out.toMembershipId, addDays(start, 20)));
    expect(back.employeeNumber).not.toBe(old);
    expect(await prisma.employeeNumberHistory.findMany({ where: { employeeNumber: old } })).toEqual(
      [expect.objectContaining({ organizationId: a.id, membershipId: person.id })],
    );

    const other = await makePerson(b);
    await expect(
      moveEmployee(inputFor(b, a, other.id, today, { employeeNumber: old })),
    ).rejects.toMatchObject({ status: 409 });
    await prisma.membership.update({ where: { id: other.id }, data: { employeeNumber: old } });
    expect(await loadMoveCheck(inputFor(b, a, other.id, today))).toMatchObject({
      employeeNumberFrom: "next",
    });
    // Their own old number is still theirs to take again.
    expect(await employeeNumberTaken(prisma, a.id, old, person.id)).toBe(false);
    expect(await employeeNumberTaken(prisma, a.id, old, null)).toBe(true);
  });

  it("puts them on the new entity's employee type, with its shift", async () => {
    const own = { organizationId: b.id };
    const evening = await prisma.shiftType.create({
      data: {
        ...own,
        name: "Evening",
        nameKey: "evening",
        code: "EVE",
        startTime: "14:00",
        endTime: "22:00",
        workingDays: [1, 2, 3, 4, 5],
      },
    });
    await prisma.employeeType.create({
      data: { ...own, name: "Contract", defaultShiftTypeId: evening.id },
    });
    const now = await makePerson(a);
    const moved = await moveEmployee(
      inputFor(a, b, now.id, first, { employmentType: "Contract", shiftTypeId: null }),
    );
    const placed = { employmentType: "Contract", shiftTypeId: evening.id };
    expect(
      await prisma.membership.findUnique({ where: { id: moved.toMembershipId } }),
    ).toMatchObject(placed);

    const later = await makePerson(a);
    const { scheduledMoveId } = await scheduleMove(
      inputFor(a, b, later.id, addDays(today, 3), {
        employmentType: "Contract",
        shiftTypeId: null,
      }),
    );
    await prisma.scheduledMove.update({
      where: { id: scheduledMoveId },
      data: { effectiveOn: toDate(first) },
    });
    // The setup is checked again on the day, and the move waits until it is back.
    await prisma.shiftType.update({ where: { id: evening.id }, data: { status: "inactive" } });
    await runDueMoves();
    expect(await prisma.scheduledMove.findUnique({ where: { id: scheduledMoveId } })).toMatchObject(
      { status: "scheduled", failure: expect.stringContaining("has no shift") },
    );
    await prisma.shiftType.update({ where: { id: evening.id }, data: { status: "active" } });
    await runDueMoves();
    expect(
      await prisma.membership.findFirst({ where: { userId: later.userId, organizationId: b.id } }),
    ).toMatchObject(placed);
  });

  it("refuses an employee type that is not set up in the new entity", async () => {
    const person = await makePerson(a);
    await prisma.employeeType.create({ data: { organizationId: a.id, name: "Only in A" } });
    await prisma.employeeType.create({ data: { organizationId: b.id, name: "No shift" } });
    const bare = await makeEntity("NoLeave");
    await prisma.leaveAllowanceOverride.deleteMany({ where: { organizationId: bare.id } });
    for (const [to, extra, status, message] of [
      [b, { employmentType: "Only in A" }, 400, "is not an employee type"],
      [b, { employmentType: "No shift", shiftTypeId: null }, 409, "has no shift"],
      [bare, {}, 409, "has no yearly leave days"],
    ] as const) {
      const refusal = { status, message: expect.stringContaining(message) };
      await expect(moveEmployee(inputFor(a, to, person.id, first, extra))).rejects.toMatchObject(
        refusal,
      );
      await expect(
        scheduleMove(inputFor(a, to, person.id, addDays(today, 3), extra)),
      ).rejects.toMatchObject(refusal);
    }
    expect(await prisma.employeeMove.count({ where: { userId: person.userId } })).toBe(0);
  });

  it("gives the yearly days again when someone comes back on a reset", async () => {
    const start = addDays(first, -20);
    const person = await makePerson(a);
    await approvedLeave(a, person.id, a.casual, addDays(start, -3), addDays(start, -3), "1.00");
    const out = await moveEmployee(inputFor(a, b, person.id, start));
    expect(await balance(a, person.id, a.casual, dayBefore(start))).toBe(0);
    const back = await moveEmployee(
      inputFor(b, a, out.toMembershipId, first, { leaveMode: "reset" }),
    );
    expect(back.toMembershipId).toBe(person.id);
    expect(await balance(a, person.id, a.casual, first)).toBe(12);
  });

  it("keeps the reset choice while a move is scheduled", async () => {
    const person = await makePerson(a);
    const used = addDays(first, -5);
    await approvedLeave(a, person.id, a.casual, used, addDays(used, 1), "2.00");
    const { scheduledMoveId } = await scheduleMove(
      inputFor(a, b, person.id, addDays(today, 3), { leaveMode: "reset" }),
    );
    await prisma.scheduledMove.update({
      where: { id: scheduledMoveId },
      data: { effectiveOn: toDate(first) },
    });
    await runDueMoves();
    const move = await prisma.employeeMove.findFirstOrThrow({
      where: { fromMembershipId: person.id },
    });
    expect(await balance(b, move.toMembershipId, b.casual, first)).toBe(12);
  });

  it("carries the balance when the two entities use different leave years", async () => {
    const quarterly = await makeLeaveType(b, "Quarterly leave", 20, { resetIntervalDays: 90 });
    const person = await makePerson(a);
    const left = await balance(a, person.id, a.casual, dayBefore(first));
    expect(left).toBeGreaterThan(0);
    const moved = await moveEmployee(
      inputFor(a, b, person.id, first, {
        leave: [
          { leaveTypeId: a.casual.id, toLeaveTypeId: quarterly.id },
          { leaveTypeId: a.compOff.id, toLeaveTypeId: null },
        ],
      }),
    );
    expect(await balance(b, moved.toMembershipId, quarterly, first)).toBe(left);
  });

  it("adds two types matched to one, and drops what is not carried", async () => {
    const study = await makeLeaveType(a, "Study leave", 2);
    const [one, two] = [await makePerson(a), await makePerson(a)];
    const casual = await balance(a, one.id, a.casual, dayBefore(first));
    const studyLeft = await balance(a, one.id, study, dayBefore(first));
    expect([casual > 0, studyLeft]).toEqual([true, 2]);
    const base = inputFor(a, b, one.id, first).leave;
    const both = await moveEmployee(
      inputFor(a, b, one.id, first, {
        leave: [...base, { leaveTypeId: study.id, toLeaveTypeId: b.casual.id }],
      }),
    );
    expect(await balance(b, both.toMembershipId, b.casual, first)).toBe(casual + studyLeft);
    const dropped = await moveEmployee(
      inputFor(a, b, two.id, first, {
        leave: [...base, { leaveTypeId: study.id, toLeaveTypeId: null }],
      }),
    );
    expect(await balance(b, dropped.toMembershipId, b.casual, first)).toBe(casual);
  });

  it("splits approved leave across the move and keeps the total the same", async () => {
    const person = await makePerson(a);
    const start = addDays(first, -2);
    const end = addDays(first, 1);
    const before = await balance(a, person.id, a.casual, dayBefore(first));
    const leave = await approvedLeave(a, person.id, a.casual, start, end, "4.00");
    const moved = await moveEmployee(inputFor(a, b, person.id, first));
    const rows = await prisma.leaveRequest.findMany({
      where: { membershipId: { in: [person.id, moved.toMembershipId] } },
      orderBy: { startDate: "asc" },
    });
    expect(rows.find((row) => row.id === leave.id)!.status).toBe("cancelled");
    expect(
      rows
        .filter((row) => row.status === "approved")
        .map((row) => [row.organizationId, row.startDate, row.endDate, row.dayCount]),
    ).toEqual([
      [a.id, toDate(start), toDate(dayBefore(first)), "2.00"],
      [b.id, toDate(first), toDate(end), "2.00"],
    ]);
    expect(await balance(b, moved.toMembershipId, b.casual, first)).toBe(before - 4);
  });

  it("moves unused comp off with its expiry date, and attendance from the first day", async () => {
    const person = await makePerson(a);
    const worked = addDays(first, -3);
    const expiresOn = toDate(addDays(today, 40));
    const credit = await prisma.compOffCredit.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        leaveTypeId: a.compOff.id,
        sourceWorkDate: toDate(worked),
        amount: "1.00",
        consumedAmount: "0.50",
        expiresOn,
      },
    });
    for (const [amount, entryType] of [
      ["1.00", "comp_off"],
      ["-0.50", "request_debit"],
    ] as const) {
      await prisma.leaveBalanceLedger.create({
        data: {
          organizationId: a.id,
          membershipId: person.id,
          leaveTypeId: a.compOff.id,
          amount,
          entryType,
          sourceType: entryType === "comp_off" ? "comp_off_credit" : "leave_request",
          sourceId: credit.id,
          effectiveFrom: toDate(worked),
        },
      });
    }
    const day = (workDate: string) =>
      prisma.attendanceRecord.create({
        data: {
          organizationId: a.id,
          membershipId: person.id,
          workDate: toDate(workDate),
          checkIn: new Date(`${workDate}T03:30:00Z`),
          checkOut: new Date(`${workDate}T12:30:00Z`),
          status: "present",
        },
      });
    const [before, after] = [await day(dayBefore(first)), await day(first)];
    const mapping = await prisma.biometricUserMapping.create({
      data: { organizationId: a.id, membershipId: person.id, deviceUserId: "77" },
    });

    const moved = await moveEmployee(inputFor(a, b, person.id, first));
    expect(
      await prisma.compOffCredit.findFirst({ where: { membershipId: moved.toMembershipId } }),
    ).toMatchObject({ amount: "0.50", status: "available", expiresOn, leaveTypeId: b.compOff.id });
    expect(await balance(b, moved.toMembershipId, b.compOff, first)).toBe(0.5);
    expect(await balance(a, person.id, a.compOff, dayBefore(first))).toBe(0);
    const records = await prisma.attendanceRecord.findMany({
      where: { id: { in: [before.id, after.id] } },
      orderBy: { workDate: "asc" },
    });
    expect(records.map((row) => row.organizationId)).toEqual([a.id, b.id]);
    expect(records[1]).toMatchObject({ membershipId: moved.toMembershipId });
    expect(moved.biometric).toBe("moved");
    expect(await prisma.biometricUserMapping.findUnique({ where: { id: mapping.id } })).toBeNull();
    expect(
      await prisma.biometricUserMapping.findFirst({ where: { organizationId: b.id } }),
    ).toMatchObject({ deviceUserId: "77", membershipId: moved.toMembershipId });
  });

  it("returns to A and on to C, and each entity reads only what came before", async () => {
    const start = addDays(today, -60);
    const person = await makePerson(a);
    const toB = await moveEmployee(inputFor(a, b, person.id, start));
    const carried = await balance(b, toB.toMembershipId, b.casual, addDays(start, 19));
    expect(carried).toBeGreaterThan(0);
    const back = await moveEmployee(inputFor(b, a, toB.toMembershipId, addDays(start, 20)));
    expect(back.toMembershipId).toBe(person.id);
    expect(await balance(a, person.id, a.casual, addDays(start, 20))).toBe(carried);
    expect(
      await prisma.employmentStint.findMany({ where: { membershipId: person.id } }),
    ).toMatchObject([{ endedOn: toDate(dayBefore(start)) }]);
    const toC = await moveEmployee(inputFor(a, c, person.id, addDays(start, 40)));

    const names = async (entity: Entity, membershipId: string) =>
      (await loadEarlierEmployment(prisma, entity.id, membershipId)).map(
        (row) => row.organizationId,
      );
    expect((await names(c, toC.toMembershipId)).sort()).toEqual([a.id, b.id].sort());
    expect(await names(b, toB.toMembershipId)).toEqual([a.id]);
    expect(await names(a, toC.toMembershipId)).toEqual([]);
  });

  it("blocks each unsafe case", async () => {
    const person = await makePerson(a);
    // A future day is allowed: the move waits for it.
    expect(await blockersOf(person.id, addDays(today, 1))).toEqual([]);
    expect(await blockersOf(person.id, `${thisYear - 2}-01-10`)).toContain("move_date");

    const report = await makePerson(a);
    await prisma.membership.update({
      where: { id: report.id },
      data: { reportsToMembershipId: person.id },
    });
    await prisma.leaveRequest.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        leaveTypeId: a.casual.id,
        startDate: toDate(today),
        endDate: toDate(today),
        dayCount: "1.00",
        balanceAtSubmit: "1.00",
      },
    });
    await prisma.payrollPeriodLock.create({
      data: {
        organizationId: b.id,
        periodName: "Locked",
        startDate: toDate(first),
        endDate: toDate(addDays(first, 27)),
        locked: true,
      },
    });
    const run = await prisma.payrollRun.create({
      data: {
        entityId: a.id,
        periodYear: thisYear,
        periodMonth: Number(today.slice(5, 7)),
        periodStart: toDate(first),
        periodEnd: toDate(addDays(first, 27)),
        currency: "INR",
        excluded: [],
        calculatedAt: new Date(),
        createdByUserId: a.adminUserId,
      },
    });
    await prisma.payslip.create({
      data: {
        runId: run.id,
        entityId: a.id,
        membershipId: person.id,
        status: "finalized",
        currency: "INR",
        daysInPeriod: 30,
        employedDays: 30,
        unpaidLeaveDays: 0,
        paidDays: 30,
        monthlyCtc: 1,
        grossEarnings: 1,
        totalDeductions: 0,
        reimbursementTotal: 0,
        employerContributions: 0,
        lopAmount: 0,
        netPay: 1,
        employee: {},
        notes: [],
        calculatedAt: new Date(),
      },
    });
    const category = await prisma.reimbursementCategory.create({
      data: { entityId: a.id, name: "Travel", nameKey: "travel" },
    });
    const claim = (status: string) =>
      prisma.reimbursementClaim.create({
        data: {
          entityId: a.id,
          membershipId: person.id,
          categoryId: category.id,
          status,
          expenseDate: toDate(first),
          description: "Taxi",
          currency: "INR",
          amountClaimed: 10,
        },
      });
    await claim("submitted");
    await claim("approved");
    await prisma.exitCase.create({
      data: { organizationId: a.id, membershipId: person.id, exitType: "resignation" },
    });
    await prisma.department.update({
      where: { id: a.departmentId },
      data: { headMembershipId: person.id },
    });
    const found = await blockersOf(person.id);
    for (const id of [
      "direct_reports",
      "pending_leave",
      "locked_period_there",
      "settled_payslip",
      "pending_claims",
      "exit_case",
      "department_head",
    ]) {
      expect(found).toContain(id);
    }
    // The last month is still open here, so the approved claim can be paid with it.
    expect(found).not.toContain("unpaid_claims");
    expect(
      await blockersOf(person.id, addDays(first, 1) <= today ? addDays(first, 1) : first),
    ).toContain(addDays(first, 1) <= today ? "unpaid_claims" : "settled_payslip");
    await expect(moveEmployee(inputFor(a, b, person.id, first))).rejects.toMatchObject({
      status: 409,
    });
    expect(await prisma.employeeMove.count({ where: { userId: person.userId } })).toBe(0);
  });

  it("refuses someone already in B, and anyone who runs B", async () => {
    const person = await makePerson(a);
    await prisma.membership.create({
      data: {
        userId: person.userId,
        organizationId: b.id,
        roleSlug: "org_admin",
        isEmployed: false,
      },
    });
    expect(await blockersOf(person.id)).toContain("already_in_entity");
  });

  it("keeps their employee number, unless someone in B already has it", async () => {
    const numberOf = async (id: string) =>
      (await prisma.membership.findUniqueOrThrow({ where: { id } })).employeeNumber;
    const keeps = await makePerson(a);
    expect(await loadMoveCheck(inputFor(a, b, keeps.id, first))).toMatchObject({
      suggestedEmployeeNumber: keeps.employeeNumber,
      employeeNumberFrom: "same",
    });
    const kept = await moveEmployee(inputFor(a, b, keeps.id, first));
    expect(await numberOf(kept.toMembershipId)).toBe(keeps.employeeNumber);
    expect(await numberOf(keeps.id)).toBe(keeps.employeeNumber);

    const clashes = await makePerson(a);
    const holder = await makePerson(b);
    await prisma.membership.update({
      where: { id: holder.id },
      data: { employeeNumber: clashes.employeeNumber },
    });
    expect(await loadMoveCheck(inputFor(a, b, clashes.id, first))).toMatchObject({
      suggestedEmployeeNumber: "EMP-0001",
      employeeNumberFrom: "next",
    });
    await expect(
      moveEmployee(inputFor(a, b, clashes.id, first, { employeeNumber: clashes.employeeNumber })),
    ).rejects.toMatchObject({ status: 409 });
    const next = await moveEmployee(inputFor(a, b, clashes.id, first));
    expect(await numberOf(next.toMembershipId)).toBe("EMP-0001");

    // Someone new in A took the number, so coming back gives them the one they had there.
    await prisma.membership.update({
      where: { id: next.toMembershipId },
      data: { employeeNumber: "B-7" },
    });
    await prisma.membership.update({
      where: { id: (await makePerson(a)).id },
      data: { employeeNumber: "B-7" },
    });
    expect(await loadMoveCheck(inputFor(b, a, next.toMembershipId, today))).toMatchObject({
      suggestedEmployeeNumber: clashes.employeeNumber,
      employeeNumberFrom: "earlier",
    });
  });

  it("refuses choices from a third entity, a suspended entity, and the same entity", async () => {
    const person = await makePerson(a);
    const refuse = (extra: Partial<MoveInput>) =>
      expect(moveEmployee(inputFor(a, b, person.id, first, extra))).rejects.toMatchObject({
        status: 400,
      });
    const manager = await makePerson(c);
    await refuse({ departmentId: c.departmentId });
    await refuse({ designationId: c.designationId });
    await refuse({ shiftTypeId: c.shiftTypeId });
    await refuse({ reportsToMembershipId: manager.id });
    await refuse({
      leave: [
        { leaveTypeId: a.casual.id, toLeaveTypeId: c.casual.id },
        { leaveTypeId: a.compOff.id, toLeaveTypeId: null },
      ],
    });
    await refuse({ toOrganizationId: a.id });
    await prisma.organization.update({ where: { id: b.id }, data: { status: "SUSPENDED" } });
    await refuse({});
    // Someone else's person cannot be moved by naming their id.
    await expect(moveEmployee(inputFor(a, c, manager.id, first))).rejects.toMatchObject({
      status: 404,
    });
    expect(
      (await prisma.membership.findUniqueOrThrow({ where: { id: person.id } })).employmentStatus,
    ).toBe("active");
  });

  it("changes nothing when it fails half way", async () => {
    const person = await makePerson(a);
    await prisma.attendanceRecord.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        workDate: toDate(first),
        status: "present",
      },
    });
    vi.mocked(dayEngine.recomputeAttendanceRange).mockRejectedValueOnce(new Error("boom"));
    await expect(moveEmployee(inputFor(a, b, person.id, first))).rejects.toThrow("boom");
    expect(await prisma.membership.findMany({ where: { userId: person.userId } })).toMatchObject([
      { id: person.id, employmentStatus: "active", lastWorkingDay: null },
    ]);
    expect(await prisma.employeeMove.count({ where: { userId: person.userId } })).toBe(0);
    expect(await prisma.attendanceRecord.count({ where: { organizationId: b.id } })).toBe(0);
    expect(await prisma.leaveBalanceLedger.count({ where: { organizationId: b.id } })).toBe(0);
  });

  it("lists every leave type, and keeps B's own days for one with nothing to carry", async () => {
    const festival = await makeLeaveType(a, "Festival leave", 0);
    const person = await makePerson(a);
    const check = await loadMoveCheck(inputFor(a, b, person.id, first));
    expect(check.leave.find((row) => row.leaveTypeId === festival.id)).toMatchObject({
      days: "0.00",
      given: false,
    });
    const optional = await makeLeaveType(b, "Optional leave", 3);
    const moved = await moveEmployee(
      inputFor(a, b, person.id, first, {
        leave: [
          ...inputFor(a, b, person.id, first).leave,
          { leaveTypeId: festival.id, toLeaveTypeId: optional.id },
        ],
      }),
    );
    expect(await balance(b, moved.toMembershipId, optional, first)).toBe(3);
  });

  it("shows days carried to a leave type the new job title is not given", async () => {
    const unpaid = await makeLeaveType(b, "Unpaid leave", 0);
    const person = await makePerson(a);
    const left = await balance(a, person.id, a.casual, dayBefore(first));
    const moved = await moveEmployee(
      inputFor(a, b, person.id, first, {
        leave: [
          { leaveTypeId: a.casual.id, toLeaveTypeId: unpaid.id },
          { leaveTypeId: a.compOff.id, toLeaveTypeId: null },
        ],
      }),
    );
    const shown = await listBalances(b.id, moved.toMembershipId);
    expect(Number(shown.find((row) => row.leaveTypeId === unpaid.id)?.balance)).toBe(left);
  });

  it("waits for a future first day, then moves them on it", async () => {
    const person = await makePerson(a);
    const input = inputFor(a, b, person.id, addDays(today, 3));
    await expect(moveEmployee(input)).rejects.toMatchObject({ status: 409 });
    const { scheduledMoveId } = await scheduleMove(input);
    await runDueMoves();
    const stays = await prisma.membership.findUniqueOrThrow({ where: { id: person.id } });
    expect(stays.employmentStatus).toBe("active");
    await expect(scheduleMove({ ...input, toOrganizationId: c.id })).rejects.toMatchObject({
      blockers: expect.arrayContaining([expect.objectContaining({ id: "move_scheduled" })]),
    });

    // Its day comes, but a leave request is still open.
    const where = { id: scheduledMoveId };
    await prisma.scheduledMove.update({ where, data: { effectiveOn: toDate(first) } });
    const pending = await prisma.leaveRequest.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        leaveTypeId: a.casual.id,
        startDate: toDate(today),
        endDate: toDate(today),
        dayCount: "1.00",
        status: "pending",
        balanceAtSubmit: "12.00",
      },
    });
    await runDueMoves();
    expect(await prisma.scheduledMove.findUniqueOrThrow({ where })).toMatchObject({
      status: "scheduled",
      failure: expect.stringMatching(/Approve or reject/),
    });
    await prisma.leaveRequest.delete({ where: { id: pending.id } });

    await Promise.all([runDueMoves(), runDueMoves()]);
    expect(await prisma.scheduledMove.findUniqueOrThrow({ where })).toMatchObject({
      status: "done",
      pendingKey: null,
      failure: null,
    });
    const moves = await prisma.employeeMove.findMany({ where: { fromMembershipId: person.id } });
    expect(moves.map((row) => row.effectiveOn)).toEqual([toDate(first)]);
  });

  it("picks another number when a suggested one is taken after scheduling, but not a typed one", async () => {
    const schedule = async (typed: boolean) => {
      const person = await makePerson(a);
      const { scheduledMoveId } = await scheduleMove(
        inputFor(a, b, person.id, addDays(today, 3), {
          employeeNumber: typed ? person.employeeNumber : null,
        }),
      );
      await prisma.membership.update({
        where: { id: (await makePerson(b)).id },
        data: { employeeNumber: person.employeeNumber },
      });
      const where = { id: scheduledMoveId };
      await prisma.scheduledMove.update({ where, data: { effectiveOn: toDate(first) } });
      return { person, where };
    };
    const open = await schedule(false);
    const strict = await schedule(true);
    await runDueMoves();

    expect(await prisma.scheduledMove.findUniqueOrThrow({ where: open.where })).toMatchObject({
      status: "done",
      failure: null,
    });
    const moved = await prisma.employeeMove.findFirstOrThrow({
      where: { fromMembershipId: open.person.id },
      include: { toMembership: true },
    });
    expect(moved.toMembership.employeeNumber).toBeTruthy();
    expect(moved.toMembership.employeeNumber).not.toBe(open.person.employeeNumber);

    expect(await prisma.scheduledMove.findUniqueOrThrow({ where: strict.where })).toMatchObject({
      status: "scheduled",
      failure: "That employee ID was already used in the new entity.",
    });
  });

  it("lets only one of two simultaneous moves through", async () => {
    const person = await makePerson(a);
    const results = await Promise.allSettled([
      moveEmployee(inputFor(a, b, person.id, first)),
      moveEmployee(inputFor(a, c, person.id, first)),
    ]);
    expect(results.filter((row) => row.status === "fulfilled")).toHaveLength(1);
    expect(results.find((row) => row.status === "rejected")).toMatchObject({
      reason: { status: 409 },
    });
    expect(
      await prisma.membership.count({
        where: { userId: person.userId, employmentStatus: "active" },
      }),
    ).toBe(1);
  });
});
