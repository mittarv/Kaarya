/**
 * Runs against a real, throwaway MySQL database with every migration deployed:
 *   MOVE_DB_TEST=1 DATABASE_URL=mysql://... npx vitest run move.db.test
 * It only adds its own entities and never touches other rows.
 */
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import { loadEarlierEmployment } from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import * as dayEngine from "../attendance/attendance-day-engine.js";
import { payrollPeriod } from "../payroll/payslip-calc.js";
import { loadPayslipDetail, personPayslips } from "../payroll/payslip-read.js";
import { applyPayslipAction, calculateRun } from "../payroll/payroll-run.service.js";
import { professionalTaxId } from "../payroll/professional-tax.js";
import { salaryTdsId } from "../payroll/salary-tds.js";
import { balanceSummary } from "../leave/leave.service.js";
import { dayBefore } from "./move.rules.js";
import { loadMoveCheck, moveEmployee, type MoveInput } from "./move.service.js";

vi.mock("../attendance/attendance-day-engine.js", async (original) => {
  const actual = await original<typeof dayEngine>();
  return { ...actual, recomputeAttendanceRange: vi.fn(actual.recomputeAttendanceRange) };
});
vi.mock("../notifications/events/employee-move.js", () => ({ notifyEmployeeMoved: vi.fn() }));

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
const withPayroll = async (entity: Entity) => {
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
    tdsSettings: { slabs: [{ upTo: null, amount: 300 }] },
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
      makeEntity("PayA").then(withPayroll),
      makeEntity("PayB").then(withPayroll),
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

    // Both views in B list A's payslips next to B's; A never lists B's.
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
    expect(await blockersOf(person.id, addDays(today, 1))).toContain("move_date");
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
      "locked_period",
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
