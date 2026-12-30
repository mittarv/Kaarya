/**
 * Runs against a real, throwaway MySQL database with every migration deployed:
 *   TYPE_CHANGE_DB_TEST=1 DATABASE_URL=mysql://... npx vitest run type-change.db.test
 * It only adds its own entities and never touches other rows.
 */
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import { prisma } from "../../lib/prisma.js";
import { errorHandler } from "../../middleware/error.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import { balanceSummary } from "../leave/leave.service.js";
import {
  notifyTypeChanged,
  notifyTypeChangeStopped,
} from "../notifications/events/employment-change.js";
import workspaceRouter from "../organization/workspace.routes.js";
import employeesRouter from "./employees.routes.js";
import { loadMoveCheck } from "./move.service.js";
import { runDueChanges } from "./type-change.scheduler.js";
import {
  applyChange,
  loadChangeReview,
  saveChange,
  type ChangeInput,
} from "./type-change.service.js";

vi.mock("../notifications/events/employment-change.js", () => ({
  notifyTypeChanged: vi.fn(),
  notifyTypeChangeStopped: vi.fn(),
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

const suite = process.env.TYPE_CHANGE_DB_TEST === "1" ? describe : describe.skip;

const today = todayInTimeZone("Asia/Kolkata");
const day = (offset: number) =>
  new Date(Date.parse(`${today}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
/** Their leave year started about five weeks ago, whatever today is. */
const JOINED = day(-400);

const makeEntity = async (name: string) => {
  const key = `${name}-${randomUUID().slice(0, 8)}`;
  const org = await prisma.organization.create({
    data: { name: key, slug: key.toLowerCase(), subdomain: key.toLowerCase() },
  });
  const own = { organizationId: org.id };
  await prisma.organizationModule.create({ data: { ...own, moduleId: "time_leave" } });
  await prisma.orgRole.create({
    data: {
      ...own,
      slug: "org_admin",
      name: "Entity Admin",
      permissions: {
        create: ["people.read", "people.edit", "people.change_type", "roles.manage"].map(
          (permission) => ({ permission, scope: "ORGANIZATION" }),
        ),
      },
    },
  });
  await prisma.orgRole.create({ data: { ...own, slug: "member", name: "Member" } });
  const place = async (department: string, title: string) => {
    const row = await prisma.department.create({
      data: { ...own, name: department, nameKey: department.toLowerCase() },
    });
    const role = await prisma.designation.create({
      data: {
        ...own,
        departmentId: row.id,
        name: title,
        nameKey: title.toLowerCase(),
        parentKey: `department:${row.id}`,
      },
    });
    return { departmentId: row.id, designationId: role.id };
  };
  const shift = (shiftName: string, startTime: string) =>
    prisma.shiftType.create({
      data: {
        ...own,
        name: shiftName,
        nameKey: shiftName.toLowerCase(),
        code: shiftName.toUpperCase(),
        startTime,
        endTime: "18:00",
        workingDays: [0, 1, 2, 3, 4, 5, 6],
      },
    });
  const halfShift = await shift("Half", "14:00");
  const fullShift = await shift("Full", "09:00");
  const type = (typeName: string, defaultShiftTypeId: string) =>
    prisma.employeeType.create({ data: { ...own, name: typeName, defaultShiftTypeId } });
  const intern = await type("Intern", halfShift.id);
  const fullTime = await type("Full-Time", fullShift.id);
  const leaveType = async (
    leaveName: string,
    days: { intern?: number; fullTime?: number },
    compOff = false,
  ) => {
    const row = await prisma.leaveType.create({
      data: {
        ...own,
        name: leaveName,
        nameKey: leaveName.toLowerCase(),
        code: leaveName.slice(0, 8).toUpperCase(),
        annualAllowance: 0,
        carryForward: true,
        compOff,
      },
    });
    for (const [scopeId, count] of [
      [intern.id, days.intern],
      [fullTime.id, days.fullTime],
    ] as const) {
      if (count === undefined) continue;
      await prisma.leaveAllowanceOverride.create({
        data: { ...own, leaveTypeId: row.id, scopeKind: "employee-type", scopeId, days: count },
      });
    }
    return row;
  };
  const admin = await prisma.membership.create({
    data: {
      organization: { connect: { id: org.id } },
      roleSlug: "org_admin",
      user: { create: { email: `admin-${key}@example.test`, firstName: "Admin", lastName: name } },
    },
  });
  return {
    id: org.id,
    admin,
    design: await place("Design", "Design Intern"),
    engineering: await place("Engineering", "Engineer"),
    hr: await place("People", "HR Admin"),
    halfShift,
    fullShift,
    intern,
    fullTime,
    casual: await leaveType("Casual leave", { intern: 12, fullTime: 24 }),
    exam: await leaveType("Exam leave", { intern: 6 }),
    earned: await leaveType("Earned leave", { fullTime: 15 }),
    compOff: await leaveType("Comp off", {}, true),
  };
};
type Entity = Awaited<ReturnType<typeof makeEntity>>;

const makePerson = (entity: Entity, extra: object = {}) =>
  prisma.membership.create({
    data: {
      organization: { connect: { id: entity.id } },
      user: {
        create: { email: `${randomUUID()}@example.test`, firstName: "Asha", lastName: "Demo" },
      },
      roleSlug: "member",
      isEmployed: true,
      employmentStatus: "active",
      employmentType: "Intern",
      employeeNumber: `E-${randomUUID().slice(0, 6)}`,
      department: { connect: { id: entity.design.departmentId } },
      designation: { connect: { id: entity.design.designationId } },
      shiftType: { connect: { id: entity.halfShift.id } },
      joinedOn: toDate(JOINED),
      ...extra,
    },
  });

const inputFor = (
  entity: Entity,
  membershipId: string,
  extra: Partial<ChangeInput> = {},
): ChangeInput => ({
  organizationId: entity.id,
  membershipId,
  effectiveOn: today,
  employmentType: "Full-Time",
  designationId: null,
  leaveTreatment: "carry",
  leaveTargets: [{ leaveTypeId: entity.exam.id, toLeaveTypeId: null }],
  ...extra,
});

const save = (entity: Entity, input: ChangeInput) =>
  saveChange({
    ...input,
    reason: "Internship finished",
    actor: { userId: entity.admin.userId, name: "Admin A" },
  });

const balance = async (
  entity: Entity,
  membershipId: string,
  leaveType: Entity["casual"],
  date = today,
) =>
  Number(
    (await balanceSummary(prisma, { organizationId: entity.id, membershipId, leaveType, date }))
      .balance,
  );

const leave = async (
  entity: Entity,
  membershipId: string,
  startDate: string,
  endDate: string,
  dayCount: string,
  status = "approved",
  leaveType = entity.casual,
) => {
  const row = await prisma.leaveRequest.create({
    data: {
      organizationId: entity.id,
      membershipId,
      leaveTypeId: leaveType.id,
      startDate: toDate(startDate),
      endDate: toDate(endDate),
      dayCount,
      status,
      balanceAtSubmit: "12.00",
    },
  });
  if (status === "approved") {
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
  }
  return row;
};

const memberNow = (id: string) => prisma.membership.findUniqueOrThrow({ where: { id } });
const changeRows = (membershipId: string) =>
  prisma.leaveBalanceLedger.count({ where: { membershipId, sourceType: "employment_change" } });
const blockerIds = async (input: ChangeInput) =>
  (await loadChangeReview(input)).blockers.map((row) => row.id);
/** As if the server was off since that day: the start date has passed and nothing has run yet. */
const reachDate = (changeId: string, effectiveOn: string) =>
  prisma.employmentChange.update({
    where: { id: changeId },
    data: { effectiveOn: toDate(effectiveOn) },
  });

suite("employee type change", { timeout: 60_000 }, () => {
  let a: Entity;
  beforeAll(async () => {
    a = await makeEntity("TypeA");
  }, 60_000);
  beforeEach(() => vi.clearAllMocks());

  it("changes type, role, department and shift today, and carries the leave", async () => {
    const person = await makePerson(a);
    await leave(a, person.id, day(-10), day(-6), "5.00");
    const input = inputFor(a, person.id, { designationId: a.engineering.designationId });

    const review = await loadChangeReview(input);
    expect(review.blockers).toEqual([]);
    expect(review.leave.find((row) => row.name === "Casual leave")).toMatchObject({
      balance: "7.00",
      after: "7.00",
    });
    expect((await memberNow(person.id)).employmentType).toBe("Intern");

    const saved = await save(a, input);
    expect(saved.scheduled).toBe(false);
    expect(await memberNow(person.id)).toMatchObject({
      employmentType: "Full-Time",
      departmentId: a.engineering.departmentId,
      designationId: a.engineering.designationId,
      shiftTypeId: a.fullShift.id,
      employeeNumber: person.employeeNumber,
    });
    expect(await balance(a, person.id, a.casual)).toBe(7);
    // New to them, so it starts at its yearly days.
    expect(await balance(a, person.id, a.earned)).toBe(15);
    expect(await balance(a, person.id, a.exam)).toBe(0);
    expect(await prisma.membership.count({ where: { userId: person.userId } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { resourceId: person.id } })).toBe(1);
    expect(
      await prisma.employmentChange.findUnique({ where: { id: saved.changeId } }),
    ).toMatchObject({
      status: "applied",
      pendingKey: null,
      before: { type: "Intern", department: "Design", jobTitle: "Design Intern", shift: "Half" },
      after: {
        type: "Full-Time",
        department: "Engineering",
        jobTitle: "Engineer",
        shift: "Full",
      },
    });
    expect(notifyTypeChanged).toHaveBeenCalledTimes(1);
  });

  it("starts leave again on reset, with leave booked from the date taken off", async () => {
    const person = await makePerson(a);
    await leave(a, person.id, day(-10), day(-6), "5.00");
    await leave(a, person.id, day(-1), day(1), "3.00");
    await save(a, inputFor(a, person.id, { leaveTreatment: "reset", leaveTargets: [] }));
    // One of the three days was before the change.
    expect(await balance(a, person.id, a.casual)).toBe(22);
  });

  it("moves a balance that ends to the chosen leave type, and leaves comp off alone", async () => {
    const person = await makePerson(a);
    await prisma.leaveBalanceLedger.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        leaveTypeId: a.compOff.id,
        amount: "2.00",
        entryType: "adjustment",
        sourceType: "test",
        sourceId: randomUUID(),
        effectiveFrom: toDate(day(-3)),
      },
    });
    const without = inputFor(a, person.id, { leaveTargets: [] });
    expect(await blockerIds(without)).toEqual(["leave_target"]);
    const wrong = [{ leaveTypeId: a.exam.id, toLeaveTypeId: a.compOff.id }];
    expect(await blockerIds({ ...without, leaveTargets: wrong })).toEqual(["leave_target"]);

    const target = [{ leaveTypeId: a.exam.id, toLeaveTypeId: a.earned.id }];
    await save(a, { ...without, leaveTargets: target });
    expect(await balance(a, person.id, a.earned)).toBe(21);
    expect(
      await prisma.leaveBalanceLedger.findMany({
        where: { membershipId: person.id, leaveTypeId: a.compOff.id },
        select: { amount: true },
      }),
    ).toEqual([{ amount: "2.00" }]);
  });

  it("gives the same balance after going there and back in one leave year", async () => {
    const person = await makePerson(a);
    await leave(a, person.id, day(-10), day(-6), "5.00");
    await save(a, inputFor(a, person.id, { effectiveOn: day(-2) }));
    await save(
      a,
      inputFor(a, person.id, {
        employmentType: "Intern",
        leaveTargets: [{ leaveTypeId: a.earned.id, toLeaveTypeId: null }],
      }),
    );
    expect(await balance(a, person.id, a.casual)).toBe(7);
  });

  it("changes nothing before the date, then works out leave for the date when it runs late", async () => {
    const person = await makePerson(a);
    const saved = await save(a, inputFor(a, person.id, { effectiveOn: day(5) }));
    expect(saved.scheduled).toBe(true);
    await runDueChanges();
    expect((await memberNow(person.id)).employmentType).toBe("Intern");
    expect(await changeRows(person.id)).toBe(0);
    expect(await blockerIds(inputFor(a, person.id))).toEqual(["change_scheduled"]);
    await prisma.user.update({ where: { id: person.userId }, data: { phone: "+919800000000" } });

    await reachDate(saved.changeId, day(-3));
    await prisma.employmentChange.update({
      where: { id: saved.changeId },
      data: { leaveTreatment: "reset" },
    });
    await leave(a, person.id, day(-2), day(-1), "2.00");
    await runDueChanges();
    expect((await memberNow(person.id)).employmentType).toBe("Full-Time");
    expect(await balance(a, person.id, a.casual)).toBe(22);
    const user = await prisma.user.findUniqueOrThrow({ where: { id: person.userId } });
    expect(user.phone).toBe("+919800000000");
  });

  it("applies once when two servers run it together", async () => {
    const person = await makePerson(a);
    const { changeId } = await save(a, inputFor(a, person.id, { effectiveOn: day(5) }));
    await reachDate(changeId, today);
    await Promise.allSettled([applyChange(changeId), applyChange(changeId)]);
    expect((await memberNow(person.id)).employmentType).toBe("Full-Time");
    const rows = await prisma.leaveBalanceLedger.findMany({
      where: { membershipId: person.id, sourceType: "employment_change" },
    });
    expect(new Set(rows.map((row) => row.leaveTypeId)).size).toBe(rows.length);
    expect(await balance(a, person.id, a.casual)).toBe(12);
    expect(notifyTypeChanged).toHaveBeenCalledTimes(1);
  });

  it("waits with a reason while leave is pending, tells people once, then goes through", async () => {
    const person = await makePerson(a);
    const { changeId } = await save(a, inputFor(a, person.id, { effectiveOn: day(5) }));
    const request = await leave(a, person.id, day(1), day(2), "2.00", "pending");
    await reachDate(changeId, today);
    await runDueChanges();
    await runDueChanges();
    expect(await prisma.employmentChange.findUnique({ where: { id: changeId } })).toMatchObject({
      status: "scheduled",
      failure: expect.stringContaining("Approve or reject 1 leave request"),
    });
    expect((await memberNow(person.id)).employmentType).toBe("Intern");
    expect(await changeRows(person.id)).toBe(0);
    expect(notifyTypeChangeStopped).toHaveBeenCalledTimes(1);

    await prisma.leaveRequest.update({ where: { id: request.id }, data: { status: "rejected" } });
    await runDueChanges();
    expect((await memberNow(person.id)).employmentType).toBe("Full-Time");
  });

  it("waits when payroll is locked or settled after it was scheduled", async () => {
    const waits = async (changeId: string, membershipId: string, reason: string) => {
      await runDueChanges();
      expect(await prisma.employmentChange.findUnique({ where: { id: changeId } })).toMatchObject({
        status: "scheduled",
        failure: expect.stringContaining(reason),
      });
      expect((await memberNow(membershipId)).employmentType).toBe("Intern");
      expect(await changeRows(membershipId)).toBe(0);
    };
    const schedule = async () => {
      const person = await makePerson(a);
      const { changeId } = await save(a, inputFor(a, person.id, { effectiveOn: day(5) }));
      await reachDate(changeId, today);
      return { changeId, membershipId: person.id };
    };

    const locked = await schedule();
    const lock = await prisma.payrollPeriodLock.create({
      data: {
        organizationId: a.id,
        periodName: "This week",
        startDate: toDate(day(-3)),
        endDate: toDate(day(3)),
        locked: true,
      },
    });
    await waits(locked.changeId, locked.membershipId, "Unlock that payroll period");
    await prisma.payrollPeriodLock.delete({ where: { id: lock.id } });
    await runDueChanges();
    expect((await memberNow(locked.membershipId)).employmentType).toBe("Full-Time");

    const paid = await schedule();
    const run = await prisma.payrollRun.create({
      data: {
        entityId: a.id,
        periodYear: Number(today.slice(0, 4)),
        periodMonth: Number(today.slice(5, 7)),
        periodStart: toDate(day(-3)),
        periodEnd: toDate(day(3)),
        currency: "INR",
        excluded: [],
        calculatedAt: new Date(),
        createdByUserId: a.admin.userId,
      },
    });
    const payslip = await prisma.payslip.create({
      data: {
        runId: run.id,
        entityId: a.id,
        membershipId: paid.membershipId,
        status: "finalized",
        currency: "INR",
        daysInPeriod: 7,
        employedDays: 7,
        unpaidLeaveDays: 0,
        paidDays: 7,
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
    await waits(paid.changeId, paid.membershipId, "already paid");
    await prisma.payslip.delete({ where: { id: payslip.id } });
    await prisma.payrollRun.delete({ where: { id: run.id } });
    await runDueChanges();
    expect((await memberNow(paid.membershipId)).employmentType).toBe("Full-Time");
  });

  it("stops when the new type has no leave days or no active shift", async () => {
    const person = await makePerson(a);
    const bare = await prisma.employeeType.create({
      data: { organizationId: a.id, name: "Contractor" },
    });
    const input = inputFor(a, person.id, { employmentType: bare.name });
    const ids = await blockerIds(input);
    expect(ids).toContain("no_shift");
    expect(ids).toContain("no_leave_days");
    await expect(save(a, input)).rejects.toMatchObject({ status: 409 });
    expect(await prisma.employmentChange.count({ where: { membershipId: person.id } })).toBe(0);

    // Removed after it was scheduled: nothing is half applied.
    const { changeId } = await save(a, inputFor(a, person.id, { effectiveOn: day(5) }));
    await reachDate(changeId, today);
    await prisma.shiftType.update({ where: { id: a.fullShift.id }, data: { status: "inactive" } });
    await runDueChanges();
    expect((await memberNow(person.id)).employmentType).toBe("Intern");
    expect(await changeRows(person.id)).toBe(0);
    await prisma.shiftType.update({ where: { id: a.fullShift.id }, data: { status: "active" } });
    await runDueChanges();
    expect((await memberNow(person.id)).employmentType).toBe("Full-Time");
  });

  it("refuses a locked payroll period, leave booked in a type that ends, and people who left", async () => {
    const person = await makePerson(a);
    await leave(a, person.id, day(3), day(3), "1.00", "approved", a.exam);
    expect(await blockerIds(inputFor(a, person.id))).toEqual(["booked_leave"]);

    const lock = await prisma.payrollPeriodLock.create({
      data: {
        organizationId: a.id,
        periodName: "This week",
        startDate: toDate(day(-3)),
        endDate: toDate(day(3)),
        locked: true,
      },
    });
    const other = await makePerson(a);
    expect(await blockerIds(inputFor(a, other.id))).toEqual(["locked_period"]);
    await prisma.payrollPeriodLock.delete({ where: { id: lock.id } });

    const leaver = await makePerson(a, { lastWorkingDay: toDate(day(-1)) });
    expect(await blockerIds(inputFor(a, leaver.id))).toEqual(["leaving"]);
    const gone = await makePerson(a, { employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS });
    expect(await blockerIds(inputFor(a, gone.id))).toContain("not_employed");
  });

  it("keeps old leave and attendance as they were", async () => {
    const person = await makePerson(a);
    await leave(a, person.id, day(-10), day(-6), "5.00");
    await prisma.attendanceRecord.create({
      data: {
        organizationId: a.id,
        membershipId: person.id,
        workDate: toDate(day(-4)),
        status: "present",
        shiftTypeId: a.halfShift.id,
      },
    });
    const old = async () => ({
      leave: await prisma.leaveRequest.findMany({ where: { membershipId: person.id } }),
      attendance: await prisma.attendanceRecord.findMany({
        where: { membershipId: person.id, workDate: { lt: toDate(day(-2)) } },
      }),
    });
    const before = await old();
    await save(a, inputFor(a, person.id, { effectiveOn: day(-2) }));
    expect(await old()).toEqual(before);
  });

  it("stops an entity move while a type change is waiting", async () => {
    const person = await makePerson(a);
    const b = await makeEntity("TypeB");
    await save(a, inputFor(a, person.id, { effectiveOn: day(5) }));
    const check = await loadMoveCheck({
      organizationId: a.id,
      membershipId: person.id,
      toOrganizationId: b.id,
      effectiveOn: today,
    });
    expect(check.blockers.map((row) => row.id)).toContain("type_change_scheduled");
  });

  describe("requests", () => {
    const app = express().use(express.json());
    app.use("/employees", employeesRouter);
    app.use("/workspace", workspaceRouter);
    app.use(errorHandler);
    const server = app.listen(0);
    afterAll(() => server.close());

    const call = async (memberId: string, method: string, path: string, body?: object) => {
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, {
        method,
        headers: { "x-member": memberId, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const text = await res.text();
      return {
        status: res.status,
        ...(text.startsWith("{") ? (JSON.parse(text) as { message?: string; data?: never }) : {}),
      };
    };
    const change = {
      effectiveOn: day(5),
      employmentType: "Full-Time",
      leaveTreatment: "reset",
      reason: "Internship finished",
    };

    it("saves, lists, cancels, and can be scheduled again", async () => {
      const person = await makePerson(a);
      const url = `/employees/${person.userId}`;
      const saved = await call(a.admin.id, "POST", `${url}/type-change`, change);
      expect(saved.status).toBe(201);
      const list = await call(a.admin.id, "GET", `${url}/type-changes`);
      expect(list.data).toMatchObject([
        { status: "scheduled", to: "Full-Time", changedBy: "Admin TypeA", effectiveOn: day(5) },
      ]);
      const cancel = `${url}/type-changes/${(saved.data as unknown as { id: string }).id}/cancel`;
      expect((await call(a.admin.id, "POST", cancel)).status).toBe(200);
      expect((await call(a.admin.id, "POST", cancel)).status).toBe(409);
      expect((await call(a.admin.id, "POST", `${url}/type-change`, change)).status).toBe(201);
    });

    it("refuses missing choices and anything that is not part of the change", async () => {
      const person = await makePerson(a);
      const url = `/employees/${person.userId}/type-change`;
      for (const wrong of [
        { ...change, employeeNumber: "NEW-1" },
        { ...change, leaveTreatment: undefined },
        { ...change, reason: " " },
        { ...change, effectiveOn: "2026-02-31" },
      ]) {
        expect((await call(a.admin.id, "POST", url, wrong)).status).toBe(400);
      }
      expect(await prisma.employmentChange.count({ where: { membershipId: person.id } })).toBe(0);
    });

    it("keeps out HR Admin, employees, the person themselves and other entities", async () => {
      const person = await makePerson(a);
      const hr = await makePerson(a, { designation: { connect: { id: a.hr.designationId } } });
      const b = await makeEntity("TypeC");
      const url = `/employees/${person.userId}/type-change`;
      expect((await call(hr.id, "POST", url, change)).status).toBe(403);
      expect((await call(person.id, "POST", url, change)).status).toBe(403);
      expect((await call(hr.id, "GET", `${url}s`)).status).toBe(403);
      expect(
        (await call(a.admin.id, "POST", `/employees/${a.admin.userId}/type-change`, change)).status,
      ).toBe(403);
      expect((await call(b.admin.id, "POST", url, change)).status).toBe(404);
      const foreign = { ...change, designationId: b.engineering.designationId };
      expect((await call(a.admin.id, "POST", url, foreign)).status).toBe(409);
      expect((await memberNow(person.id)).employmentType).toBe("Intern");
    });

    it("does not let the profile forms replace a type, but still lets an empty one be set", async () => {
      const person = await makePerson(a);
      const url = `/employees/${person.userId}`;
      const edit = (employmentType: string) => call(a.admin.id, "PATCH", url, { employmentType });
      expect(await edit("Full-Time")).toMatchObject({
        status: 409,
        message: "Use Change employee type, so the date and history are kept.",
      });
      expect((await edit("Intern")).status).toBe(200);

      const blank = await makePerson(a, { employmentType: null });
      const set = await call(a.admin.id, "PATCH", `/employees/${blank.userId}`, {
        employmentType: "Intern",
      });
      expect(set.status).toBe(200);

      await prisma.membership.update({
        where: { id: a.admin.id },
        data: { employmentType: "Intern" },
      });
      const self = await call(a.admin.id, "PATCH", "/workspace/me/profile", {
        section: "job",
        employmentType: "Full-Time",
      });
      expect(self.status).toBe(409);
      expect((await memberNow(a.admin.id)).employmentType).toBe("Intern");
    });
  });
});
