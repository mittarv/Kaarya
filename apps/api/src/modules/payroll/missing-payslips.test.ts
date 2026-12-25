import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: {} }));

import {
  addMissingPayslips,
  assertRunOpen,
  calculateRun,
  findMissingPayslips,
  periodLockActive,
} from "./payroll-run.service.js";
import { findStaleDrafts } from "./stale-drafts.js";

type Row = Record<string, any>;

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const plain = (value: unknown) => (value instanceof Date ? value.getTime() : (value ?? null));

const OPERATORS: Record<string, (value: any, wanted: any) => boolean> = {
  in: (value, wanted) => wanted.includes(value),
  notIn: (value, wanted) => !wanted.includes(value),
  not: (value, wanted) => plain(value) !== plain(wanted),
  lt: (value, wanted) => value !== null && plain(value) < plain(wanted),
  lte: (value, wanted) => value !== null && plain(value) <= plain(wanted),
  gt: (value, wanted) => value !== null && plain(value) > plain(wanted),
  gte: (value, wanted) => value !== null && plain(value) >= plain(wanted),
};

/** Enough of Prisma's `where` to filter rows the way the database would. */
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([key, wanted]) => {
    if (wanted === undefined) return true;
    if (key === "AND") return wanted.every((part: Row) => matches(row, part));
    if (key === "OR") return wanted.some((part: Row) => matches(row, part));
    if (key === "NOT") return !matches(row, wanted);
    const value = row[key] ?? null;
    if (wanted === null || typeof wanted !== "object" || wanted instanceof Date) {
      return plain(value) === plain(wanted);
    }
    if (Object.keys(wanted).every((name) => name in OPERATORS)) {
      return Object.entries(wanted).every(([name, against]) => OPERATORS[name]!(value, against));
    }
    return value !== null && matches(value, wanted);
  });

/** Payroll tables in memory, so months added one after another see each other. */
const database = (seed: Record<string, Row[]>) => {
  const tables: Record<string, Row[]> = { ...seed };
  const rows = (model: string) => (tables[model] ??= []);
  let ids = 0;
  const related: Record<string, (row: Row) => Row> = {
    payslip: (row) => ({
      ...row,
      run: rows("payrollRun").find((run) => run.id === row.runId),
      items: rows("payslipItem").filter(
        (item) => item.payslipId === row.id && item.source === "structure",
      ),
    }),
    payslipAdjustment: (row) => ({
      ...row,
      payslip: related.payslip!(rows("payslip").find((slip) => slip.id === row.payslipId)!),
    }),
    payslipItem: (row) => ({
      ...row,
      payslip: related.payslip!(rows("payslip").find((slip) => slip.id === row.payslipId)!),
    }),
  };
  const read = (model: string, args: Row = {}) => {
    const found = rows(model)
      .map((row) => (related[model] ? related[model](row) : { ...row }))
      .filter((row) => matches(row, args.where));
    const order = [args.orderBy ?? []].flat().map((entry) => Object.entries(entry)[0]!);
    return found.sort((a, b) => {
      for (const [key, direction] of order) {
        const [left, right] = [plain(a[key]) as never, plain(b[key]) as never];
        if (left !== right) return (left < right ? -1 : 1) * (direction === "desc" ? -1 : 1);
      }
      return 0;
    });
  };
  const insert = (model: string, data: Row) => {
    const row = { id: `${model}-${(ids += 1)}`, ...data };
    rows(model).push(row);
    return row;
  };
  const change = (model: string, args: Row) => {
    const ids = new Set(read(model, args).map((row) => row.id));
    const hit = rows(model).filter((row) => ids.has(row.id));
    for (const row of hit) Object.assign(row, args.data);
    return hit;
  };
  const methods: Record<string, (model: string, args: Row) => unknown> = {
    findMany: read,
    findFirst: (model, args) => read(model, args)[0] ?? null,
    findUnique: (model, args) => read(model, args)[0] ?? null,
    findUniqueOrThrow: (model, args) => {
      const [row] = read(model, args);
      if (!row) throw new Error(`No ${model}`);
      return row;
    },
    count: (model, args) => read(model, args).length,
    create: (model, args) => insert(model, args.data),
    createMany: (model, args) => {
      for (const data of args.data) insert(model, data);
      return { count: args.data.length };
    },
    update: (model, args) => change(model, args)[0],
    updateMany: (model, args) => ({ count: change(model, args).length }),
    deleteMany: (model, args) => {
      const gone = new Set(read(model, args).map((row) => row.id));
      tables[model] = rows(model).filter((row) => !gone.has(row.id));
      return { count: gone.size };
    },
  };
  const tx = new Proxy(
    {},
    {
      get: (_, model: string) =>
        new Proxy(
          {},
          { get: (__, method: string) => async (args: Row) => methods[method]!(model, args) },
        ),
    },
  );
  return { tx: tx as never, rows };
};

const person = (id: string, firstName: string, over: Row = {}): Row => ({
  id,
  organizationId: "o1",
  isEmployed: true,
  employmentStatus: "active",
  employeeNumber: id,
  joinedOn: day("2025-01-01"),
  rejoinedOn: null,
  lastWorkingDay: null,
  employmentStints: [],
  user: { firstName, lastName: null, email: `${id}@example.test` },
  department: null,
  designation: null,
  ...over,
});

const salary = (membershipId: string, over: Row = {}): Row => ({
  id: `salary-${membershipId}`,
  entityId: "o1",
  membershipId,
  status: "current",
  createdAt: day("2026-12-24"),
  effectiveFrom: day("2026-04-01"),
  effectiveTo: null,
  annualCtc: 372_000,
  currency: "INR",
  template: { documentTitle: null },
  lines: [
    {
      componentId: "basic",
      componentNameSnapshot: "Basic",
      componentType: "earning",
      annualAmount: 372_000,
      taxable: true,
      payFrequency: "monthly",
      sortOrder: 0,
      component: { code: null },
    },
  ],
  ...over,
});

const monthEnd = (month: number) => new Date(Date.UTC(2026, month, 0));
const run = (month: number, over: Row = {}): Row => ({
  id: `run-${month}`,
  entityId: "o1",
  periodYear: 2026,
  periodMonth: month,
  periodStart: new Date(Date.UTC(2026, month - 1, 1)),
  periodEnd: monthEnd(month),
  currency: "INR",
  excluded: [],
  closedAt: null,
  ...over,
});
const closed = { closedAt: day("2026-12-01") };
const lock = (month: number): Row => ({
  id: `lock-${month}`,
  organizationId: "o1",
  locked: true,
  startDate: new Date(Date.UTC(2026, month - 1, 1)),
  endDate: monthEnd(month),
});
const published = (membershipId: string, month: number, over: Row = {}): Row => ({
  id: `slip-${membershipId}-${month}`,
  entityId: "o1",
  runId: `run-${month}`,
  membershipId,
  status: "published",
  currency: "INR",
  finalizedAt: monthEnd(month),
  publishedAt: monthEnd(month),
  manualLopDays: 0,
  unpaidLeaveDates: {},
  tds: null,
  netPay: 31_000,
  ...over,
});
const org = { id: "o1", fiscalYearStartMonth: 4, timezone: "Asia/Kolkata" };
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

/** The design's example: April to October closed, November open, December not run. */
const varshaCase = () =>
  database({
    organization: [org],
    membership: [
      person("asha", "Asha"),
      person("varsha", "Varsha", { joinedOn: day("2026-05-15") }),
    ],
    employeeCompensation: [
      salary("asha", { createdAt: day("2025-01-01"), effectiveFrom: day("2025-01-01") }),
      salary("varsha"),
    ],
    // Out of order on purpose: months are added oldest first whatever the table order.
    payrollRun: [run(11), ...range(4, 10).map((month) => run(month, closed))],
    payrollPeriodLock: range(4, 10).map(lock),
    payslip: range(4, 11).map((month) => published("asha", month)),
    payslipItem: range(4, 11).map((month) => ({
      id: `item-${month}`,
      payslipId: `slip-asha-${month}`,
      section: "earning",
      source: "structure",
      payFrequency: "monthly",
      label: "Basic",
      amount: 31_000,
    })),
  });

const add = (tx: never, membershipId: string, runId?: string) =>
  addMissingPayslips(tx, {
    entityId: "o1",
    membershipId,
    runId,
    actorUserId: "u1",
    actorName: "Finance",
  });
const monthsMissing = async (tx: never, membershipId: string) =>
  (await findMissingPayslips(tx, "o1", { membershipId })).map((row) => row.month);
const slipsOf = (db: ReturnType<typeof database>, membershipId: string) =>
  db.rows("payslip").filter((row) => row.membershipId === membershipId);

describe("months a salary covers without a payslip", () => {
  it("lists closed and open months from joining on, oldest first, and no month without a payroll", async () => {
    const { tx } = varshaCase();
    const missing = await findMissingPayslips(tx, "o1", { membershipId: "varsha" });
    expect(missing.map((row) => [row.month, row.closed])).toEqual([
      ...range(5, 10).map((month) => [month, true]),
      [11, false],
    ]);
    expect(missing[0]).toEqual({
      runId: "run-5",
      membershipId: "varsha",
      name: "Varsha",
      year: 2026,
      month: 5,
      closed: true,
    });
  });

  it("lists the people missing from one payroll", async () => {
    const { tx } = varshaCase();
    const people = async (runId: string) =>
      (await findMissingPayslips(tx, "o1", { runId })).map((row) => row.name);
    expect(await people("run-4")).toEqual([]);
    expect(await people("run-6")).toEqual(["Varsha"]);
  });

  it("treats a closed payroll as open once its period is unlocked", async () => {
    const { tx, rows } = varshaCase();
    for (const row of rows("payrollPeriodLock")) row.locked = false;
    const missing = await findMissingPayslips(tx, "o1", { membershipId: "varsha" });
    expect(missing.some((row) => row.closed)).toBe(false);
  });

  const forPerson = (over: Row, compensation: Row[] = [salary("p1")], slips: Row[] = []) =>
    database({
      organization: [org],
      membership: [person("p1", "Person", over)],
      employeeCompensation: compensation,
      payrollRun: range(4, 11).map((month) => run(month)),
      payslip: slips,
    }).tx;

  it("stops at the last working day of someone who left", async () => {
    const left = { employmentStatus: "exited", lastWorkingDay: day("2026-07-10") };
    expect(await monthsMissing(forPerson(left), "p1")).toEqual([4, 5, 6, 7]);
  });

  it("skips the gap between two stints", async () => {
    const rejoined = {
      joinedOn: day("2026-04-01"),
      rejoinedOn: day("2026-09-01"),
      employmentStints: [{ startedOn: day("2026-04-01"), endedOn: day("2026-05-20") }],
    };
    expect(await monthsMissing(forPerson(rejoined), "p1")).toEqual([4, 5, 9, 10, 11]);
  });

  it("needs the salary and the employment on the same day", async () => {
    const until = [salary("p1", { effectiveTo: day("2026-06-09") })];
    expect(await monthsMissing(forPerson({ joinedOn: day("2026-06-10") }, until), "p1")).toEqual(
      [],
    );
  });

  it("leaves out someone marked exited without a last working day", async () => {
    expect(await monthsMissing(forPerson({ employmentStatus: "exited" }), "p1")).toEqual([]);
  });

  it("ignores a salary that was replaced", async () => {
    const replaced = [salary("p1", { status: "superseded" })];
    expect(await monthsMissing(forPerson({}, replaced), "p1")).toEqual([]);
  });

  it("does not list a skipped payslip", async () => {
    const skipped = [published("p1", 6, { status: "skipped" })];
    expect(await monthsMissing(forPerson({}, undefined, skipped), "p1")).toEqual([
      4, 5, 7, 8, 9, 10, 11,
    ]);
  });
});

describe("adding the missing payslips", () => {
  it("creates a draft per month, paid from the joining date", async () => {
    const db = varshaCase();
    const added = await add(db.tx, "varsha");
    expect(added.map((row) => row.month)).toEqual(range(5, 11));
    const slips = slipsOf(db, "varsha");
    expect(slips.map((row) => row.runId)).toEqual(range(5, 11).map((month) => `run-${month}`));
    expect(slips.every((row) => row.status === "draft")).toBe(true);
    // May: 15 to 31 May is 17 of 31 days.
    expect(slips.map((row) => row.netPay)).toEqual([17_000, ...range(6, 11).map(() => 31_000)]);
  });

  it("changes nobody else's payslip", async () => {
    const db = varshaCase();
    const others = () =>
      JSON.stringify([
        slipsOf(db, "asha"),
        db.rows("payslipItem").filter((row) => String(row.payslipId).startsWith("slip-asha")),
      ]);
    const before = others();
    await add(db.tx, "varsha");
    expect(others()).toBe(before);
  });

  it("reopens closed payrolls but keeps attendance and leave locked", async () => {
    const db = varshaCase();
    const locks = JSON.stringify(db.rows("payrollPeriodLock"));
    await add(db.tx, "varsha");
    expect(JSON.stringify(db.rows("payrollPeriodLock"))).toBe(locks);
    expect(await periodLockActive(db.tx, "o1", { start: "2026-06-01", end: "2026-06-30" })).toBe(
      true,
    );
    const byMonth = (month: number) =>
      db.rows("payrollRun").find((row) => row.periodMonth === month) as never;
    await expect(assertRunOpen(db.tx, byMonth(6))).resolves.toBeUndefined();
    await expect(assertRunOpen(db.tx, byMonth(4))).rejects.toThrow("April 2026 payroll is closed");
  });

  it("writes each month added and each month reopened to the audit log", async () => {
    const db = varshaCase();
    await add(db.tx, "varsha");
    const entries = db.rows("auditLog").map((row) => row.description);
    expect(entries.filter((text) => text.startsWith("Added Varsha"))).toHaveLength(7);
    expect(entries.filter((text) => text.startsWith("Reopened"))).toHaveLength(6);
    expect(entries).toContain("Added Varsha to May 2026 payroll.");
    expect(entries).toContain(
      "Reopened May 2026 payroll to add Varsha. Attendance and leave stay locked.",
    );
  });

  it("adds one month only when a payroll is named", async () => {
    const db = varshaCase();
    await add(db.tx, "varsha", "run-7");
    expect(slipsOf(db, "varsha").map((row) => row.runId)).toEqual(["run-7"]);
    expect(await monthsMissing(db.tx, "varsha")).toEqual([5, 6, 8, 9, 10, 11]);
  });

  it("adds nothing the second time", async () => {
    const db = varshaCase();
    await add(db.tx, "varsha");
    const before = JSON.stringify([db.rows("payslip"), db.rows("auditLog")]);
    expect(await add(db.tx, "varsha")).toEqual([]);
    expect(JSON.stringify([db.rows("payslip"), db.rows("auditLog")])).toBe(before);
  });

  it("does not replace a skipped payslip", async () => {
    const db = varshaCase();
    const skipped = published("varsha", 6, { status: "skipped", skipReason: "On hold" });
    db.rows("payslip").push(skipped);
    const before = JSON.stringify(skipped);
    await add(db.tx, "varsha");
    expect(JSON.stringify(slipsOf(db, "varsha").filter((row) => row.runId === "run-6"))).toBe(
      `[${before}]`,
    );
    const june = db.rows("payrollRun").find((row) => row.periodMonth === 6)!;
    expect(june.closedAt).toEqual(closed.closedAt);
  });

  it("finds nobody from another entity", async () => {
    const db = varshaCase();
    const elsewhere = { entityId: "o2", actorUserId: "u1", actorName: "Finance" };
    expect(await addMissingPayslips(db.tx, { ...elsewhere, membershipId: "varsha" })).toEqual([]);
    expect(slipsOf(db, "varsha")).toEqual([]);
  });

  it("puts April's arrears on one added month, not on each", async () => {
    const db = database({
      organization: [org],
      membership: [person("p1", "Person")],
      employeeCompensation: [salary("p1")],
      payrollRun: range(4, 8).map((month) => run(month)),
      payslip: [published("p1", 4, { netPay: 21_000 })],
      payslipItem: [
        {
          id: "april",
          payslipId: "slip-p1-4",
          section: "earning",
          source: "structure",
          payFrequency: "monthly",
          label: "Basic",
          amount: 21_000,
        },
      ],
    });
    await add(db.tx, "p1");
    expect(
      db.rows("payslipAdjustment").map((row) => [row.arrearsFor, row.kind, row.amount]),
    ).toEqual([["2026-04", "earning", 10_000]]);
    expect(slipsOf(db, "p1").map((row) => row.netPay)).toEqual([
      21_000, 41_000, 31_000, 31_000, 31_000,
    ]);
  });

  it("stops with the reason when a month cannot be calculated", async () => {
    const db = database({
      organization: [org],
      membership: [person("p1", "Person")],
      employeeCompensation: [
        salary("p1", { status: "historical", effectiveTo: day("2026-05-15") }),
        salary("p1", { id: "usd", currency: "USD", effectiveFrom: day("2026-05-16") }),
      ],
      payrollRun: [run(4), run(5)],
    });
    await expect(add(db.tx, "p1")).rejects.toMatchObject({
      status: 409,
      message:
        "Could not add Person to May 2026 payroll, so nothing was added. Salary versions in this period use different currencies.",
    });
  });
});

describe("drafts whose pay is out of date", () => {
  const december = async (over: Record<string, Row[]> = {}) => {
    const db = database({
      organization: [org],
      membership: [person("varsha", "Varsha"), person("ravi", "Ravi")],
      employeeCompensation: [
        salary("varsha", { createdAt: day("2026-04-01") }),
        salary("ravi", { createdAt: day("2026-04-01") }),
      ],
      payrollRun: [run(12)],
      ...over,
    });
    const payroll = db.rows("payrollRun")[0] as never;
    await calculateRun(db.tx, payroll, { actorUserId: "u1" });
    for (const slip of db.rows("payslip")) slip.calculatedAt = day("2026-12-22");
    return { ...db, stale: () => findStaleDrafts(db.tx, payroll, "u1") };
  };
  const reasons = async (db: Awaited<ReturnType<typeof december>>) =>
    (await db.stale()).map((row) => [row.name, ...row.reasons]);
  const raise = (db: Awaited<ReturnType<typeof december>>, membershipId: string) => {
    const old = db.rows("employeeCompensation").find((row) => row.membershipId === membershipId)!;
    old.status = "superseded";
    db.rows("employeeCompensation").push(
      salary(membershipId, {
        id: "raise",
        createdAt: day("2026-12-23"),
        lines: [{ ...old.lines[0], annualAmount: 744_000 }],
        annualCtc: 744_000,
      }),
    );
  };
  const leave = (over: Row = {}): Row => ({
    organizationId: "o1",
    membershipId: "ravi",
    status: "approved",
    leaveType: { paid: false },
    startDate: day("2026-12-10"),
    endDate: day("2026-12-10"),
    startHalfDay: null,
    endHalfDay: null,
    updatedAt: day("2026-12-24"),
    ...over,
  });

  it("finds none right after calculating, arrears included", async () => {
    const db = await december({
      employeeCompensation: [salary("varsha"), salary("ravi")],
      payslip: [published("ravi", 11)],
      payrollRun: [run(12), run(11)],
      payslipItem: [
        {
          id: "november",
          payslipId: "slip-ravi-11",
          section: "earning",
          source: "structure",
          payFrequency: "monthly",
          label: "Basic",
          amount: 21_000,
        },
      ],
    });
    expect(db.rows("payslipAdjustment")).toHaveLength(1);
    expect(await db.stale()).toEqual([]);
  });

  it("names the person and the day their salary changed", async () => {
    const db = await december();
    raise(db, "varsha");
    expect(await reasons(db)).toEqual([["Varsha", "Salary changed on 23 Dec"]]);
  });

  it("notices unpaid leave approved, and unpaid leave cancelled", async () => {
    const approved = await december();
    approved.rows("leaveRequest").push(leave());
    expect(await reasons(approved)).toEqual([["Ravi", "Unpaid leave changed on 24 Dec"]]);

    const cancelled = await december({ leaveRequest: [leave()] });
    cancelled.rows("leaveRequest")[0]!.status = "cancelled";
    expect(await reasons(cancelled)).toEqual([["Ravi", "Unpaid leave changed on 24 Dec"]]);
  });

  it("notices a reimbursement approved later", async () => {
    const db = await december();
    db.rows("reimbursementClaim").push({
      id: "claim",
      entityId: "o1",
      membershipId: "ravi",
      status: "ready_for_payout",
      readyForPayoutAt: null,
      payrollRecordId: null,
      currency: "INR",
      amountApproved: 900,
      expenseDate: day("2026-12-05"),
      category: { name: "Travel", taxable: false },
    });
    expect(await reasons(db)).toEqual([["Ravi", "Reimbursements changed"]]);
  });

  it("notices other changes, someone who left before the month included", async () => {
    const db = await december();
    db.rows("membership")[0]!.joinedOn = day("2026-12-16");
    db.rows("membership")[1]!.lastWorkingDay = day("2026-11-30");
    expect(await reasons(db)).toEqual([
      ["Ravi", "Pay details changed"],
      ["Varsha", "Pay details changed"],
    ]);
  });

  it("says nothing about paid leave, or about someone already published", async () => {
    const db = await december();
    db.rows("leaveRequest").push(leave({ leaveType: { paid: true } }));
    raise(db, "varsha");
    db.rows("payslip").find((row) => row.membershipId === "varsha")!.status = "published";
    expect(await db.stale()).toEqual([]);
  });

  it("writes nothing while checking", async () => {
    const db = await december();
    raise(db, "varsha");
    db.rows("membership")[1]!.lastWorkingDay = day("2026-11-30");
    const tables = ["payslip", "payslipItem", "payslipAdjustment", "reimbursementClaim"];
    const copy = () =>
      JSON.stringify([...tables, "payrollRun", "auditLog"].map((name) => db.rows(name)));
    const before = copy();
    expect(await db.stale()).toHaveLength(2);
    expect(copy()).toBe(before);
  });
});
