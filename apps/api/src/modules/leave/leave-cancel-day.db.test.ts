/**
 * Runs against a real, throwaway MySQL database with every migration deployed:
 *   LEAVE_CANCEL_DB_TEST=1 DATABASE_URL=mysql://... npx vitest run leave-cancel-day.db.test
 * It only adds its own entities and never touches other rows.
 */
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import express, { type NextFunction, type Request, type Response } from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { toDate } from "../../lib/date-only.js";
import { prisma } from "../../lib/prisma.js";
import { errorHandler } from "../../middleware/error.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import { consumeCompOffCredits } from "./comp-off.service.js";
import leaveRouter from "./leave.routes.js";
import { balanceSummary } from "./leave.service.js";

vi.mock("../notifications/events/leave.js", async (original) =>
  Object.fromEntries(Object.keys(await original<object>()).map((name) => [name, vi.fn()])),
);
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

const suite = process.env.LEAVE_CANCEL_DB_TEST === "1" ? describe : describe.skip;

const makeEntity = async () => {
  const key = `cancel-${randomUUID().slice(0, 8)}`;
  const org = await prisma.organization.create({ data: { name: key, slug: key, subdomain: key } });
  const own = { organizationId: org.id };
  await prisma.organizationModule.create({ data: { ...own, moduleId: "time_leave" } });
  const role = (slug: string, permissions: string[], scope: string) =>
    prisma.orgRole.create({
      data: {
        ...own,
        slug,
        name: slug,
        permissions: { create: permissions.map((permission) => ({ permission, scope })) },
      },
    });
  // The leave permissions the built-in roles start with.
  const everything = ["view", "create", "edit", "delete", "approve"].map((name) => `leave.${name}`);
  await role("org_admin", everything, "ORGANIZATION");
  await role("hr", everything, "ORGANIZATION");
  await role("manager", ["leave.view", "leave.create", "leave.approve"], "TEAM");
  await role("member", ["leave.view", "leave.create"], "ORGANIZATION");
  const shift = await prisma.shiftType.create({
    data: {
      ...own,
      name: "Day",
      nameKey: "day",
      code: "DAY",
      startTime: "09:00",
      endTime: "18:00",
      workingDays: [1, 2, 3, 4, 5],
    },
  });
  const person = (roleSlug: string, managerId?: string) =>
    prisma.membership.create({
      data: {
        organization: { connect: { id: org.id } },
        user: {
          create: { email: `${randomUUID()}@example.test`, firstName: roleSlug, lastName: "Demo" },
        },
        roleSlug,
        isEmployed: true,
        employmentStatus: "active",
        employeeNumber: `E-${randomUUID().slice(0, 6)}`,
        shiftType: { connect: { id: shift.id } },
        joinedOn: toDate("2026-01-05"),
        ...(managerId ? { reportsTo: { connect: { id: managerId } } } : {}),
      },
    });
  const leaveType = (name: string, compOff = false) =>
    prisma.leaveType.create({
      data: {
        ...own,
        name,
        nameKey: name.toLowerCase(),
        code: name.toUpperCase(),
        annualAllowance: compOff ? 0 : 12,
        compOff,
      },
    });
  const admin = await person("org_admin");
  const manager = await person("manager");
  return {
    id: org.id,
    admin,
    manager,
    hr: await person("hr"),
    report: await person("member", manager.id),
    other: await person("member"),
    casual: await leaveType("Casual"),
    compOff: await leaveType("Comp", true),
  };
};
type Entity = Awaited<ReturnType<typeof makeEntity>>;

const giveLeave = async (
  entity: Entity,
  membershipId: string,
  startDate: string,
  endDate: string,
  dayCount: string,
  leaveType = entity.casual,
) => {
  const own = { organizationId: entity.id, membershipId, leaveTypeId: leaveType.id };
  const row = await prisma.leaveRequest.create({
    data: {
      ...own,
      startDate: toDate(startDate),
      endDate: toDate(endDate),
      dayCount,
      status: "approved",
      balanceAtSubmit: "12.00",
      reason: "Family trip",
      approvedByMembershipId: entity.manager.id,
      approvedAt: new Date(),
    },
  });
  await prisma.leaveBalanceLedger.create({
    data: {
      ...own,
      amount: `-${dayCount}`,
      entryType: "request_debit",
      sourceType: "leave_request",
      sourceId: row.id,
      effectiveFrom: row.startDate,
      effectiveTo: row.endDate,
    },
  });
  return row;
};

const leavesOf = async (membershipId: string) =>
  (
    await prisma.leaveRequest.findMany({ where: { membershipId }, orderBy: { startDate: "asc" } })
  ).map((row) => [
    row.startDate.toISOString().slice(0, 10),
    row.endDate.toISOString().slice(0, 10),
    row.dayCount,
    row.status,
  ]);

const balanceOf = async (entity: Entity, membershipId: string, leaveType = entity.casual) => {
  const summary = await balanceSummary(prisma, {
    organizationId: entity.id,
    membershipId,
    leaveType,
    date: "2026-11-17",
  });
  return [Number(summary.balance), Number(summary.used)];
};

suite("cancelling one date of an approved leave", { timeout: 60_000 }, () => {
  let entity: Entity;
  let base = "";
  const app = express().use(express.json()).use("/leave", leaveRouter);
  /** app.ts answers errors that carry a status the same way before the shared handler. */
  app.use(
    (err: { status?: number; message: string }, req: Request, res: Response, next: NextFunction) =>
      err.status
        ? res.status(err.status).json({ message: err.message })
        : errorHandler(err, req, res, next),
  );
  const server = app.listen(0);

  const call = async (as: string, path: string, body?: object) => {
    const res = await fetch(`${base}${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", "x-member": as },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, body: await res.json() };
  };
  const cancel = (as: string, id: string, date: string) =>
    call(as, `/requests/${id}/cancel`, { date, cancelReason: "Came to work" });

  beforeAll(async () => {
    entity = await makeEntity();
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/leave`;
  }, 60_000);
  afterAll(() => {
    server.close();
  });

  it("gives back one day and leaves the days around it approved", async () => {
    const { id } = await prisma.membership.findUniqueOrThrow({ where: { id: entity.report.id } });
    await prisma.leaveBalanceLedger.create({
      data: {
        organizationId: entity.id,
        membershipId: id,
        leaveTypeId: entity.casual.id,
        amount: "12.00",
        entryType: "adjustment",
        sourceType: "test",
        sourceId: randomUUID(),
        effectiveFrom: toDate("2026-02-02"),
      },
    });
    const row = await giveLeave(entity, id, "2026-11-16", "2026-11-18", "3.00");
    const record = (date: string) =>
      prisma.attendanceRecord.create({
        data: {
          organizationId: entity.id,
          membershipId: id,
          workDate: toDate(date),
          status: "on_leave",
          leaveRequestId: row.id,
        },
      });
    for (const date of ["2026-11-16", "2026-11-17", "2026-11-18"]) await record(date);
    expect(await balanceOf(entity, id)).toEqual([9, 3]);

    const result = await cancel(entity.admin.id, row.id, "2026-11-17");
    expect(result.status).toBe(200);
    expect(await leavesOf(id)).toEqual([
      ["2026-11-16", "2026-11-16", "1.00", "approved"],
      ["2026-11-17", "2026-11-17", "1.00", "cancelled"],
      ["2026-11-18", "2026-11-18", "1.00", "approved"],
    ]);
    expect(await balanceOf(entity, id)).toEqual([10, 2]);

    const kept = await prisma.leaveRequest.findMany({
      where: { membershipId: id, status: "approved" },
      orderBy: { startDate: "asc" },
    });
    expect(kept.every((leave) => leave.reason === "Family trip")).toBe(true);
    const attendance = await prisma.attendanceRecord.findMany({
      where: { membershipId: id },
      orderBy: { workDate: "asc" },
    });
    expect(attendance[0]).toMatchObject({ status: "on_leave", leaveRequestId: kept[0]!.id });
    expect(attendance[1]?.leaveRequestId ?? null).toBeNull();
    expect(attendance.at(-1)).toMatchObject({ status: "on_leave", leaveRequestId: kept[1]!.id });

    // A day that stayed can be cancelled later, and nothing is given back twice.
    expect((await cancel(entity.admin.id, kept[0]!.id, "2026-11-16")).status).toBe(200);
    expect(await balanceOf(entity, id)).toEqual([11, 1]);
    expect((await cancel(entity.admin.id, row.id, "2026-11-17")).status).toBe(409);
    expect(await balanceOf(entity, id)).toEqual([11, 1]);
  });

  it("lets a manager cancel for the team only, and nobody for themselves", async () => {
    const { admin, manager, report, other } = entity;
    const mine = await giveLeave(entity, report.id, "2026-10-05", "2026-10-07", "3.00");
    const outside = await giveLeave(entity, other.id, "2026-10-05", "2026-10-07", "3.00");
    const own = await giveLeave(entity, manager.id, "2026-10-05", "2026-10-07", "3.00");
    const adminOwn = await giveLeave(entity, admin.id, "2026-10-05", "2026-10-07", "3.00");

    const flags = async (as: string, of: string) =>
      (await call(as, `/requests?membershipId=${of}&from=2026-10-05&to=2026-10-07`)).body.data.map(
        (row: { canCancel: boolean }) => row.canCancel,
      );
    expect(await flags(manager.id, report.id)).toEqual([true]);
    expect(await flags(admin.id, other.id)).toEqual([true]);
    expect(await flags(entity.hr.id, other.id)).toEqual([true]);
    // An employee cannot even list a colleague's requests.
    expect((await call(report.id, `/requests?membershipId=${other.id}`)).status).toBe(403);
    expect(await flags(admin.id, admin.id)).toEqual([false]);
    expect((await call(report.id, "/requests?mine=true")).body.data[0].canCancel).toBe(false);

    expect((await cancel(report.id, mine.id, "2026-10-06")).status).toBe(403);
    expect((await cancel(report.id, outside.id, "2026-10-06")).status).toBe(403);
    expect((await cancel(manager.id, outside.id, "2026-10-06")).status).toBe(403);
    expect((await cancel(manager.id, own.id, "2026-10-06")).status).toBe(403);
    expect((await cancel(admin.id, adminOwn.id, "2026-10-06")).status).toBe(403);
    expect((await cancel(manager.id, mine.id, "2026-10-06")).status).toBe(200);
    expect((await cancel(entity.hr.id, own.id, "2026-10-06")).status).toBe(200);

    const elsewhere = await makeEntity();
    expect((await cancel(elsewhere.admin.id, outside.id, "2026-10-06")).status).toBe(404);
  });

  it("refuses weekends, dates outside the leave and a locked payroll month", async () => {
    const id = entity.other.id;
    const row = await giveLeave(entity, id, "2026-08-31", "2026-09-07", "6.00");
    for (const date of ["2026-09-05", "2026-09-08"]) {
      expect((await cancel(entity.admin.id, row.id, date)).status).toBe(409);
    }
    expect((await cancel(entity.admin.id, row.id, "soon")).status).toBe(400);
    await prisma.payrollPeriodLock.create({
      data: {
        organizationId: entity.id,
        periodName: "August 2026",
        startDate: toDate("2026-08-01"),
        endDate: toDate("2026-08-31"),
        locked: true,
      },
    });
    expect((await cancel(entity.admin.id, row.id, "2026-08-31")).status).toBe(409);
    expect((await cancel(entity.admin.id, row.id, "2026-09-02")).status).toBe(200);
  });

  it("cancels two dates at the same moment without giving a day back twice", async () => {
    const { id } = entity.other;
    const row = await giveLeave(entity, id, "2026-12-07", "2026-12-11", "5.00");
    const [, usedBefore] = await balanceOf(entity, id);
    const results = await Promise.all(
      ["2026-12-08", "2026-12-08", "2026-12-10"].map((d) => cancel(entity.admin.id, row.id, d)),
    );
    expect(results.map((result) => result.status).toSorted()).toEqual([200, 409, 409]);
    expect((await balanceOf(entity, id))[1]).toBe(usedBefore! - 1);
  });

  it("returns only the comp-off credit behind the cancelled day", async () => {
    const { id } = entity.other;
    const own = { organizationId: entity.id, membershipId: id, leaveTypeId: entity.compOff.id };
    const credit = async (sourceWorkDate: string, expiresOn: string) => {
      const row = await prisma.compOffCredit.create({
        data: {
          ...own,
          amount: "1.00",
          sourceWorkDate: toDate(sourceWorkDate),
          expiresOn: toDate(expiresOn),
        },
      });
      await prisma.leaveBalanceLedger.create({
        data: {
          ...own,
          amount: "1.00",
          entryType: "comp_off",
          sourceType: "comp_off_credit",
          sourceId: row.id,
        },
      });
      return row;
    };
    const early = await credit("2026-11-01", "2099-01-01");
    const late = await credit("2026-11-08", "2099-06-01");
    const row = await giveLeave(entity, id, "2026-11-24", "2026-11-25", "2.00", entity.compOff);
    await consumeCompOffCredits(prisma, { ...own, leaveRequestId: row.id, dayCount: "2.00" });

    expect((await cancel(entity.admin.id, row.id, "2026-11-25")).status).toBe(200);
    const consumed = async (creditId: string) =>
      (await prisma.compOffCredit.findUniqueOrThrow({ where: { id: creditId } })).consumedAmount;
    expect(Number(await consumed(early.id))).toBe(1);
    expect(Number(await consumed(late.id))).toBe(0);
    expect((await balanceOf(entity, id, entity.compOff))[0]).toBe(1);
    const usages = await prisma.compOffUsage.findMany({ where: { organizationId: entity.id } });
    expect(usages).toHaveLength(1);
    expect(usages[0]!.leaveRequestId).not.toBe(row.id);
  });
});
