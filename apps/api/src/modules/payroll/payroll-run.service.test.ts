import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: {} }));

import { calculateRun, type PayrollRunRow } from "./payroll-run.service.js";

type Args = { where?: Record<string, unknown>; data?: unknown };
type Handler = (args: Args) => unknown;

/** A stand-in transaction: every query answers empty unless a handler says otherwise. */
const fakeTx = (handlers: Record<string, Handler>) => {
  const calls: Record<string, Args[]> = {};
  const tx = new Proxy(
    {},
    {
      get: (_, model: string) =>
        new Proxy(
          {},
          {
            get: (__, method: string) => async (args: Args) => {
              const key = `${model}.${method}`;
              (calls[key] ??= []).push(args);
              if (handlers[key]) return handlers[key](args ?? {});
              if (method === "findMany" || method === "groupBy") return [];
              if (method === "findFirst" || method === "findUnique") return null;
              if (method === "count") return 0;
              if (method.endsWith("Many")) return { count: 0 };
              return { id: `new-${model}` };
            },
          },
        ),
    },
  );
  return { tx: tx as never, calls };
};

const member = (lastWorkingDay: Date | null = null) => ({
  id: "m1",
  employeeNumber: "E1",
  employmentType: null,
  workLocation: null,
  joinedOn: new Date("2025-01-01T00:00:00Z"),
  rejoinedOn: null,
  lastWorkingDay,
  employmentStints: [],
  user: { firstName: "Asha", lastName: null, email: "asha@example.test" },
  department: null,
  designation: null,
});

const salary = {
  id: "c1",
  membershipId: "m1",
  createdAt: new Date("2025-01-01T00:00:00Z"),
  effectiveFrom: new Date("2025-01-01T00:00:00Z"),
  effectiveTo: null,
  annualCtc: 360_000,
  currency: "INR",
  template: { documentTitle: null },
  lines: [
    {
      componentId: "basic",
      componentNameSnapshot: "Basic",
      componentType: "earning",
      annualAmount: 360_000,
      taxable: true,
      payFrequency: "monthly",
      sortOrder: 0,
      component: { code: null },
    },
  ],
};

const february: PayrollRunRow = {
  id: "feb",
  entityId: "o1",
  periodYear: 2027,
  periodMonth: 2,
  excluded: [],
} as unknown as PayrollRunRow;

const laptop = {
  id: "plan1",
  membershipId: "m1",
  kind: "deduction",
  label: "Laptop deduction",
  amount: 2000,
  taxable: false,
  totalMonths: 6,
  startsFrom: "2026-12",
};

const lineOnDraft = (overrides: Record<string, unknown> = {}) => ({
  id: "a1",
  payslipId: "p1",
  kind: "deduction",
  label: "Laptop deduction",
  amount: 2000,
  taxable: false,
  note: null,
  arrearsFor: null,
  recurringId: "plan1",
  instalment: 1,
  instalments: 1,
  createdAt: new Date("2027-02-01T00:00:00Z"),
  ...overrides,
});

type PaidLine = { recurringId: string; instalments: number; year: number; month: number };

const paidDecemberAndJanuary: PaidLine[] = [
  { recurringId: "plan1", instalments: 1, year: 2026, month: 12 },
  { recurringId: "plan1", instalments: 1, year: 2027, month: 1 },
];

/** Applies the query's `payslip.run` period filter, as the database would. */
const inPeriodFilter = (where: Record<string, unknown> | undefined, line: PaidLine) => {
  const run = (where?.payslip as { run?: { OR?: Array<Record<string, any>> } } | undefined)?.run;
  if (!run?.OR) return true;
  return run.OR.some(
    (clause) =>
      (clause.periodYear?.lt !== undefined && line.year < clause.periodYear.lt) ||
      (clause.periodYear === line.year && line.month < clause.periodMonth.lt),
  );
};

/** February, two laptop instalments already paid in December and January. */
const februaryHandlers = (
  options: { draftLines?: unknown[]; leaves?: Date; plans?: unknown[]; paid?: PaidLine[] } = {},
): Record<string, Handler> => ({
  "organization.findUniqueOrThrow": () => ({ fiscalYearStartMonth: 4, timezone: "Asia/Kolkata" }),
  "membership.findMany": (args) => (args.where?.AND ? [member(options.leaves ?? null)] : []),
  "employeeCompensation.findMany": (args) => (args.where?.membershipId ? [salary] : []),
  "payslip.findMany": (args) =>
    args.where?.runId === "feb" && options.draftLines
      ? [
          {
            id: "p1",
            membershipId: "m1",
            status: "draft",
            manualLopDays: 0,
            extraDays: 0,
            excludedComponentIds: [],
          },
        ]
      : [],
  "payrollRecurringAdjustment.findMany": () => options.plans ?? [laptop],
  "payslipAdjustment.findMany": (args) =>
    args.where?.payslipId
      ? (options.draftLines ?? [])
      : args.where?.recurringId
        ? (options.paid ?? paidDecemberAndJanuary)
            .filter((line) => inPeriodFilter(args.where, line))
            .map(({ recurringId, instalments }) => ({ recurringId, instalments }))
        : [],
});

const savedNet = (calls: Record<string, Args[]>) => {
  const write = calls["payslip.update"]?.[0] ?? calls["payslip.create"]?.[0];
  if (!write) throw new Error("No payslip was saved.");
  return (write.data as { netPay: number }).netPay;
};

describe("repeating adjustments", () => {
  it("adds the plan's third instalment to February's new draft", async () => {
    const { tx, calls } = fakeTx(februaryHandlers());
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.createMany"]?.[0]?.data).toEqual([
      expect.objectContaining({
        kind: "deduction",
        label: "Laptop deduction",
        amount: 2000,
        taxable: false,
        recurringId: "plan1",
        instalment: 3,
        instalments: 1,
      }),
    ]);
    expect(savedNet(calls)).toBe(28000);
  });

  it("refreshes the line already on the draft", async () => {
    const { tx, calls } = fakeTx(februaryHandlers({ draftLines: [lineOnDraft()] }));
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.update"]?.[0]).toEqual({
      where: { id: "a1" },
      data: expect.objectContaining({ amount: 2000, instalment: 3, instalments: 1 }),
    });
    expect(calls["payslipAdjustment.createMany"]).toBeUndefined();
  });

  it("keeps a month Finance skipped", async () => {
    const { tx, calls } = fakeTx(februaryHandlers({ draftLines: [lineOnDraft({ amount: 0 })] }));
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.createMany"]).toBeUndefined();
    expect(calls["payslipAdjustment.deleteMany"]).toBeUndefined();
    expect(savedNet(calls)).toBe(30000);
  });

  it("drops the line once the plan is stopped", async () => {
    const { tx, calls } = fakeTx(februaryHandlers({ draftLines: [lineOnDraft()], plans: [] }));
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.deleteMany"]?.[0]).toEqual({
      where: { id: { in: ["a1"] } },
    });
    expect(savedNet(calls)).toBe(30000);
  });

  it("ignores a later month's draft when February is recalculated", async () => {
    const paid = [
      ...paidDecemberAndJanuary,
      { recurringId: "plan1", instalments: 1, year: 2027, month: 3 },
    ];
    const { tx, calls } = fakeTx(februaryHandlers({ draftLines: [lineOnDraft()], paid }));
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.update"]?.[0]?.data).toEqual(
      expect.objectContaining({ amount: 2000, instalment: 3, instalments: 1 }),
    );
  });

  it("still recovers every remaining instalment at exit when a later draft exists", async () => {
    const paid = [
      ...paidDecemberAndJanuary,
      { recurringId: "plan1", instalments: 1, year: 2027, month: 3 },
    ];
    const { tx, calls } = fakeTx(
      februaryHandlers({ leaves: new Date("2027-02-28T00:00:00Z"), paid }),
    );
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.createMany"]?.[0]?.data).toEqual([
      expect.objectContaining({ amount: 8000, instalment: 3, instalments: 4 }),
    ]);
  });

  it("recovers the four remaining instalments when the person leaves in February", async () => {
    const { tx, calls } = fakeTx(februaryHandlers({ leaves: new Date("2027-02-28T00:00:00Z") }));
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.createMany"]?.[0]?.data).toEqual([
      expect.objectContaining({ amount: 8000, instalment: 3, instalments: 4 }),
    ]);
  });
});
