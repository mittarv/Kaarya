import { describe, expect, it, vi } from "vitest";

vi.mock("../../lib/prisma.js", () => ({ Prisma: {}, prisma: {} }));

import {
  applyPayslipAction,
  calculateRun,
  deleteRun,
  estimateArrears,
  lockPayrollRuns,
  payrollDeductionsFor,
  type PayrollRunRow,
  type PreviewRow,
} from "./payroll-run.service.js";
import { salaryTdsId } from "./salary-tds.js";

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

type PaidLine = {
  recurringId: string;
  instalments: number;
  year: number;
  month: number;
  status?: string;
};

const paidDecemberAndJanuary: PaidLine[] = [
  { recurringId: "plan1", instalments: 1, year: 2026, month: 12 },
  { recurringId: "plan1", instalments: 1, year: 2027, month: 1 },
];

type Where = Record<string, any>;

const matchesNumber = (value: number, rule: any) =>
  typeof rule === "number"
    ? value === rule
    : (rule.lt === undefined || value < rule.lt) && (rule.gt === undefined || value > rule.gt);

const matchesRun = (where: Where, line: PaidLine): boolean =>
  (!where.OR || where.OR.some((clause: Where) => matchesRun(clause, line))) &&
  (where.periodYear === undefined || matchesNumber(line.year, where.periodYear)) &&
  (where.periodMonth === undefined || matchesNumber(line.month, where.periodMonth));

const matchesPayslip = (where: Where, line: PaidLine): boolean => {
  const status = line.status ?? "draft";
  return (
    (!where.OR || where.OR.some((clause: Where) => matchesPayslip(clause, line))) &&
    (where.status === undefined ||
      (typeof where.status === "string"
        ? status === where.status
        : (where.status.not === undefined || status !== where.status.not) &&
          (where.status.in === undefined || where.status.in.includes(status)))) &&
    (!where.run || matchesRun(where.run, line))
  );
};

/** Applies the query's `payslip` status and period filters, as the database would. */
const inPeriodFilter = (where: Where | undefined, line: PaidLine) =>
  !where?.payslip || matchesPayslip(where.payslip, line);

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

  it("adds nothing in February when January and March already took a two-month plan", async () => {
    const twoMonths = { ...laptop, totalMonths: 2, startsFrom: "2027-01" };
    const paid = [
      { recurringId: "plan1", instalments: 1, year: 2027, month: 1, status: "finalized" },
      { recurringId: "plan1", instalments: 1, year: 2027, month: 3, status: "finalized" },
    ];
    const { tx, calls } = fakeTx(februaryHandlers({ plans: [twoMonths], paid }));
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.createMany"]).toBeUndefined();
    expect(savedNet(calls)).toBe(30000);
  });

  it("finalizing February drops its line once January and March took a two-month plan", async () => {
    const twoMonths = { ...laptop, totalMonths: 2, startsFrom: "2027-01" };
    const paid = [
      { recurringId: "plan1", instalments: 1, year: 2027, month: 1, status: "finalized" },
      { recurringId: "plan1", instalments: 1, year: 2027, month: 3, status: "finalized" },
    ];
    const { tx, calls } = fakeTx(
      februaryHandlers({ plans: [twoMonths], paid, draftLines: [lineOnDraft({ instalment: 2 })] }),
    );
    await applyPayslipAction(tx, february, {
      action: "finalize",
      payslipIds: ["p1"],
      actorUserId: "u1",
    });
    expect(calls["payslipAdjustment.deleteMany"]?.[0]).toEqual({ where: { id: { in: ["a1"] } } });
    expect(savedNet(calls)).toBe(30000);
    expect(calls["payslip.updateMany"]?.at(-1)?.data).toEqual(
      expect.objectContaining({ status: "finalized" }),
    );
  });

  it("recovers the four remaining instalments when the person leaves in February", async () => {
    const { tx, calls } = fakeTx(februaryHandlers({ leaves: new Date("2027-02-28T00:00:00Z") }));
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.createMany"]?.[0]?.data).toEqual([
      expect.objectContaining({ amount: 8000, instalment: 3, instalments: 4 }),
    ]);
  });
});

describe("payroll-only deductions", () => {
  const component = (name: string, overrides: Record<string, unknown> = {}) => ({
    id: "pf",
    name,
    calculationMethod: "fixed",
    defaultAmount: 21_600,
    taxable: false,
    prorate: true,
    ...overrides,
  });
  const slice = (id: string, lines: Array<[string, string, string, number?]>) => ({
    compensationId: id,
    annualCtc: 600_000,
    lines: lines.map(([componentId, name, componentType, annualAmount = 21_600]) => ({
      componentId,
      name,
      componentType,
      annualAmount,
    })),
  });
  const amounts = (name: string, ...slices: unknown[]) =>
    payrollDeductionsFor([component(name)] as never, slices as never).deductions.map((item) =>
      item.byCompensationId.map((part) => part.annualAmount),
    );
  const basic: [string, string, string] = ["basic", "Basic", "earning"];
  const employer: [string, string, string] = ["epf", "Employer PF", "employer_contribution"];

  it.each(["PF", "Employee PF", "Provident Fund", "Provident Fund (PF)"])(
    "does not deduct %s from a salary that has no PF",
    (name) => expect(amounts(name, slice("c1", [basic]))).toEqual([]),
  );

  it("deducts PF from a salary that has Employer PF", () => {
    expect(amounts("Employee PF", slice("c1", [basic, employer]))).toEqual([[21_600]]);
    const none = slice("c1", [basic, ["epf", "Employer PF", "employer_contribution", 0]]);
    expect(amounts("Employee PF", none)).toEqual([]);
  });

  it("does not deduct PF twice when the salary already deducts it", () => {
    const own = slice("c1", [basic, employer, ["own", "Provident Fund", "deduction"]]);
    expect(amounts("Employee PF", own)).toEqual([]);
  });

  it("deducts PF only for the days on a salary that has it", () => {
    const [withPf, without] = [slice("c1", [basic, employer]), slice("c2", [basic])];
    expect(amounts("Employee PF", withPf, without)).toEqual([[21_600, 0]]);
  });

  it("still deducts others from everyone, but not one the salary carries itself", () => {
    expect(amounts("ESI", slice("c1", [basic]))).toEqual([[21_600]]);
    expect(amounts("ESI", slice("c1", [basic, ["pf", "ESI", "deduction"]]))).toEqual([]);
  });

  it("deducts an optional one only from salaries that have it switched on", () => {
    const lunch = component("Lunch", { id: "lunch", appliesToAll: false });
    const [on, off] = [
      { ...slice("c1", [basic]), optionalPayrollIds: ["lunch"] },
      slice("c2", [basic]),
    ];
    const of = (...slices: unknown[]) =>
      payrollDeductionsFor([lunch] as never, slices as never).deductions.map((item) =>
        item.byCompensationId.map((part) => part.annualAmount),
      );
    expect(of(on)).toEqual([[21_600]]);
    expect(of(off)).toEqual([]);
    expect(of(on, off)).toEqual([[21_600, 0]]);
  });

  it("does not block a salary without PF when the PF base is missing", () => {
    const pf = component("PF", { calculationMethod: "percent_of_component", defaultPercent: 12 });
    expect(payrollDeductionsFor([pf] as never, [slice("c1", [basic])] as never)).toEqual({
      deductions: [],
      notes: [],
    });
  });
});

describe("arrears for a finalized payslip that is not published", () => {
  const january = {
    id: "p-jan",
    membershipId: "m1",
    status: "finalized",
    currency: "INR",
    finalizedAt: new Date("2027-01-28T00:00:00Z"),
    publishedAt: null,
    manualLopDays: 0,
    unpaidLeaveDates: {},
    excludedComponentIds: [],
    tds: null,
    run: { periodYear: 2027, periodMonth: 1 },
    items: [{ section: "earning", label: "Basic", amount: 25_000 }],
  };
  const settledOnly: Handler = (args) => {
    const status = args.where?.status as { in?: string[] } | undefined;
    return args.where?.run && status?.in?.includes("finalized") ? [january] : [];
  };
  const revised = { ...salary, createdAt: new Date("2027-01-29T00:00:00Z") };

  it("adds them to the next draft, and to the estimate", async () => {
    const handlers = {
      ...februaryHandlers({ plans: [] }),
      "employeeCompensation.findMany": () => [revised],
      "payslip.findMany": settledOnly,
      "membership.findFirst": () => member(),
    };
    const { tx, calls } = fakeTx(handlers);
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslipAdjustment.createMany"]?.[0]?.data).toMatchObject([
      { kind: "earning", label: "Arrears for January 2027", amount: 5_000, arrearsFor: "2027-01" },
    ]);
    expect(calls["payslipAdjustment.createMany"]?.[0]?.data).toMatchObject([{ autoAmount: 5_000 }]);
    expect(savedNet(calls)).toBe(35_000);
    expect(await estimateArrears(fakeTx(handlers).tx, "o1", "m1")).toMatchObject([
      { key: "2027-01", amount: 5_000 },
    ]);
  });

  it("does not pay back a line left out of, or typed on, the finalized month", async () => {
    const change = { section: "earning", label: "Basic", calculated: 25_000 };
    for (const slip of [
      { excludedComponentIds: ["basic"], items: [] },
      {
        lineChanges: [{ ...change, componentId: "basic", amount: 1_000 }],
        items: [{ componentId: "basic", section: "earning", label: "Basic", amount: 1_000 }],
      },
    ]) {
      const handlers = {
        ...februaryHandlers({ plans: [] }),
        "employeeCompensation.findMany": () => [revised],
        "payslip.findMany": ((args) =>
          (settledOnly(args) as unknown[]).length ? [{ ...january, ...slip }] : []) as Handler,
        "membership.findFirst": () => member(),
      };
      const { tx, calls } = fakeTx(handlers);
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      await calculateRun(tx, february, { actorUserId: "u1" });
      expect(calls["payslipAdjustment.createMany"]).toBeUndefined();
      // oxlint-disable-next-line no-await-in-loop -- one case at a time
      expect(await estimateArrears(fakeTx(handlers).tx, "o1", "m1")).toEqual([]);
    }
  });

  it.each([
    ["earning", 1_000],
    ["deduction", 700],
  ])(
    "corrects only the rest of the month when a revision drops a typed %s",
    async (section, amount) => {
      const typed = { componentId: "extra", section, label: "Extra", amount };
      const handlers = {
        ...februaryHandlers({ plans: [] }),
        "employeeCompensation.findMany": () => [revised],
        "payslip.findMany": ((args) =>
          (settledOnly(args) as unknown[]).length
            ? [
                {
                  ...january,
                  lineChanges: [{ ...typed, calculated: 2_000 }],
                  items: [
                    { componentId: "basic", section: "earning", label: "Basic", amount: 25_000 },
                    typed,
                  ],
                },
              ]
            : []) as Handler,
        "membership.findFirst": () => member(),
      };
      const { tx, calls } = fakeTx(handlers);
      await calculateRun(tx, february, { actorUserId: "u1" });
      const added = calls["payslipAdjustment.createMany"]?.flatMap(
        (args) => args.data as unknown as Array<{ kind: string; amount: number }>,
      );
      expect(added).toEqual([expect.objectContaining({ kind: "earning", amount: 5_000 })]);
      expect(await estimateArrears(fakeTx(handlers).tx, "o1", "m1")).toEqual([
        expect.objectContaining({ amount: 5_000 }),
      ]);
    },
  );

  it("keeps a typed amount when the draft is recalculated", async () => {
    const saved = {
      componentId: "basic",
      section: "earning",
      label: "Basic",
      calculated: 1,
      amount: 12_000,
    };
    const { tx, calls } = fakeTx({
      ...februaryHandlers({ plans: [] }),
      "payslip.findMany": (args) =>
        args.where?.runId
          ? [{ id: "p1", membershipId: "m1", status: "draft", lineChanges: [saved] }]
          : [],
    });
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslip.update"]?.at(-1)?.data).toMatchObject({
      netPay: 12_000,
      lineChanges: [{ ...saved, calculated: 30_000 }],
    });
  });

  describe("when the salary changes again after they are on the draft", () => {
    /** January is now owed 5,000. February already has a line for it, worked out as 3,000. */
    const line = (overrides: Record<string, unknown> = {}) =>
      lineOnDraft({
        kind: "earning",
        label: "Arrears for January 2027",
        amount: 3_000,
        autoAmount: 3_000,
        taxable: true,
        arrearsFor: "2027-01",
        recurringId: null,
        instalment: null,
        instalments: null,
        ...overrides,
      });
    const recalculate = async (
      row: Record<string, unknown>,
      { paid = 25_000, preview }: { paid?: number; preview?: PreviewRow[] } = {},
    ) => {
      const settled = {
        ...january,
        items: [{ section: "earning", label: "Basic", amount: paid }],
      };
      const { tx, calls } = fakeTx({
        ...februaryHandlers({ plans: [] }),
        "employeeCompensation.findMany": () => [revised],
        "payslip.findMany": (args) =>
          args.where?.runId
            ? [{ id: "p1", membershipId: "m1", status: "draft", excludedComponentIds: [] }]
            : (settledOnly(args) as unknown[]).length
              ? [settled]
              : [],
        "payslipAdjustment.findMany": ({ where }: { where?: any }) =>
          where.payslipId ? [row] : [],
      });
      await calculateRun(tx, february, { actorUserId: "u1", preview });
      const saved = calls["payslip.update"]?.at(-1)?.data as
        { netPay: number; notes: Array<{ code: string; message: string }> } | undefined;
      return {
        updates: calls["payslipAdjustment.update"] ?? [],
        dropped: calls["payslipAdjustment.deleteMany"] ?? [],
        added: calls["payslipAdjustment.createMany"] ?? [],
        netPay: saved?.netPay,
        warned: saved?.notes.filter((note) => note.code === "arrears_outdated") ?? [],
      };
    };

    it("updates a line nobody edited", async () => {
      const { updates, added, netPay, warned } = await recalculate(line());
      expect(updates).toEqual([
        { where: { id: "a1" }, data: { kind: "earning", amount: 5_000, autoAmount: 5_000 } },
      ]);
      expect(added).toEqual([]);
      expect(netPay).toBe(35_000);
      expect(warned).toEqual([]);
    });

    it("turns it into a deduction when the month is now overpaid", async () => {
      const { updates, netPay } = await recalculate(line(), { paid: 32_000 });
      expect(updates).toEqual([
        { where: { id: "a1" }, data: { kind: "deduction", amount: 2_000, autoAmount: -2_000 } },
      ]);
      expect(netPay).toBe(28_000);
    });

    it("removes it when nothing is owed any more", async () => {
      const { updates, dropped, netPay } = await recalculate(line(), { paid: 30_000 });
      expect(updates).toEqual([]);
      expect(dropped).toEqual([{ where: { id: { in: ["a1"] } } }]);
      expect(netPay).toBe(30_000);
    });

    it("keeps an amount Finance edited, and says it is out of date", async () => {
      const { updates, netPay, warned } = await recalculate(line({ amount: 4_000 }));
      expect(updates).toEqual([]);
      expect(netPay).toBe(34_000);
      expect(warned[0]?.message).toContain("January 2027");
    });

    it("does not warn about an edit made to the latest amount", async () => {
      const { netPay, warned } = await recalculate(line({ amount: 4_000, autoAmount: 5_000 }));
      expect(netPay).toBe(34_000);
      expect(warned).toEqual([]);
    });

    it("keeps a line Finance removed", async () => {
      const { updates, added, netPay, warned } = await recalculate(line({ amount: 0 }));
      expect([updates, added, warned]).toEqual([[], [], []]);
      expect(netPay).toBe(30_000);
    });

    it("only warns about a line from before the worked-out amount was kept", async () => {
      const { updates, netPay, warned } = await recalculate(line({ autoAmount: null }));
      expect(updates).toEqual([]);
      expect(netPay).toBe(33_000);
      expect(warned).toHaveLength(1);
    });

    it("changes nothing while checking whether the draft is out of date", async () => {
      const preview: PreviewRow[] = [];
      const { updates, dropped } = await recalculate(line(), { preview });
      expect([updates, dropped]).toEqual([[], []]);
      expect(preview[0]?.values.netPay).toBe(35_000);
    });
  });

  describe("when February is skipped and later restored", () => {
    /** January and February payslips with their arrears lines, kept between actions. */
    const twoMonths = () => {
      const slip = (id: string, periodMonth: number, status: string) => ({
        ...january,
        id,
        status,
        netPay: 25_000,
        extraDays: 0,
        notes: [],
        finalizedAt: status === "finalized" ? new Date("2026-06-01T00:00:00Z") : null,
        run: { periodYear: 2027, periodMonth },
      });
      const jan = slip("p-jan", 1, "finalized");
      const feb = slip("p-feb", 2, "draft");
      const slips = [jan, feb] as Array<Record<string, any>>;
      let lines: Array<Record<string, any>> = [];
      const ofRun = (runId: string) => (runId === "jan" ? jan : feb);
      const { tx } = fakeTx({
        ...februaryHandlers({ plans: [] }),
        "employeeCompensation.findMany": () => [
          { ...salary, createdAt: new Date("2026-06-02T00:00:00Z") },
        ],
        "payslip.findMany": ({ where }: { where?: any }) =>
          where.runId
            ? [ofRun(where.runId)]
            : where.run?.periodEnd && jan.status !== "draft" && jan.status !== "skipped"
              ? where.run.periodEnd.lt > new Date("2027-01-31T00:00:00Z")
                ? [jan]
                : []
              : [],
        "payslip.update": ({ where, data }: any) =>
          Object.assign(
            slips.find((row) => row.id === where.id)!,
            data,
          ),
        "payslip.updateMany": ({ where, data }: any) => {
          for (const row of slips) if (where.id?.in?.includes(row.id)) Object.assign(row, data);
          return { count: 1 };
        },
        "payslipItem.createMany": ({ data }: any) => {
          for (const row of slips) {
            const own = data.filter((item: any) => item.payslipId === row.id);
            if (own.length) row.items = own.filter((item: any) => item.source === "structure");
          }
          return { count: data.length };
        },
        "payslipAdjustment.createMany": ({ data }: any) => {
          lines.push(...data);
          return { count: data.length };
        },
        "payslipAdjustment.deleteMany": ({ where }: any) => {
          if (where.id) lines = lines.filter((row) => !where.id.in.includes(row.id));
          return { count: 0 };
        },
        "payslipAdjustment.update": ({ where, data }: any) =>
          Object.assign(
            lines.find((row) => row.id === where.id)!,
            data,
          ),
        "payslipAdjustment.findFirst": ({ where }: any) =>
          feb.status !== "skipped" &&
          lines.some((row) => row.arrearsFor === where.arrearsFor && row.amount > 0)
            ? { payslip: { run: feb.run } }
            : null,
        "payslipAdjustment.findMany": ({ where }: any) =>
          where.payslipId ? lines.filter((row) => where.payslipId.in.includes(row.payslipId)) : [],
      });
      const januaryRun = { ...february, id: "jan", periodMonth: 1 } as PayrollRunRow;
      const act = (month: "jan" | "feb", action: "finalize" | "reopen" | "skip" | "restore") =>
        applyPayslipAction(tx, month === "jan" ? januaryRun : february, {
          action,
          payslipIds: [`p-${month}`],
          actorUserId: "u1",
        });
      const net = () => slips.map((row) => row.netPay);
      /** As the route does it: each action holds its lock until it is done. */
      const held = new Map<unknown, Promise<unknown>>();
      const actLocked = async (...args: Parameters<typeof act>) => {
        const run = args[0] === "jan" ? januaryRun : february;
        let release = () => {};
        const lock = {
          $queryRawUnsafe: async (_sql: string, key: unknown) => {
            const before = held.get(key);
            held.set(key, new Promise<void>((resolve) => (release = resolve)));
            await before;
          },
        };
        await lockPayrollRuns(lock as never, run.entityId);
        return act(...args).finally(release);
      };
      return {
        act,
        actLocked,
        net,
        deleteJanuary: () => deleteRun(tx, januaryRun, "u1"),
        calculateFebruary: () => calculateRun(tx, february, { actorUserId: "u1" }),
        removeArrears: () => lines.forEach((row) => (row.amount = 0)),
        changeArrears: (data: Record<string, unknown>) =>
          lines.forEach((row) => Object.assign(row, data)),
        februaryNotes: () => (feb.notes as Array<{ message: string }>).map((row) => row.message),
      };
    };

    it("drops arrears that January now pays itself", async () => {
      const { act, net, calculateFebruary } = twoMonths();
      await calculateFebruary();
      expect(net()).toEqual([25_000, 35_000]);
      await act("feb", "skip");
      await act("jan", "reopen");
      await act("jan", "finalize");
      await act("feb", "restore");
      expect(net()).toEqual([30_000, 30_000]);
    });

    it.each([
      { first: "jan", net: [30_000, 30_000], results: ["fulfilled", "fulfilled"] },
      { first: "feb", net: [25_000, 35_000], results: ["fulfilled", "rejected"] },
    ] as const)(
      "pays the raise once when reopening January overlaps the restore, $first first",
      async ({ first, net: expected, results }) => {
        const { act, actLocked, net, calculateFebruary } = twoMonths();
        await calculateFebruary();
        await act("feb", "skip");
        const actions = [() => actLocked("jan", "reopen"), () => actLocked("feb", "restore")];
        if (first === "feb") actions.reverse();
        const settled = await Promise.allSettled(actions.map((run) => run()));
        expect(settled.map((row) => row.status)).toEqual(results);
        expect(net()).toEqual(expected);
      },
    );

    it("does not delete January while February pays its arrears", async () => {
      const { deleteJanuary, calculateFebruary } = twoMonths();
      await calculateFebruary();
      await expect(deleteJanuary()).rejects.toThrow("already on the February 2027 payslip");
    });

    it("keeps an amount Finance edited", async () => {
      const { act, net, calculateFebruary, changeArrears, februaryNotes } = twoMonths();
      await calculateFebruary();
      changeArrears({ amount: 4_000 });
      await act("feb", "skip");
      await act("feb", "restore");
      expect(net()).toEqual([25_000, 34_000]);
      expect(februaryNotes()).toEqual([]);
    });

    it.each([
      { line: "an edited line", data: { amount: 4_000 }, net: 34_000, shown: "4,000" },
      { line: "an older line", data: { autoAmount: null }, net: 35_000, shown: "5,000" },
    ])("holds $line for review when January paid it meanwhile", async ({ data, ...expected }) => {
      const { act, net, calculateFebruary, changeArrears, removeArrears, februaryNotes } =
        twoMonths();
      await calculateFebruary();
      changeArrears(data);
      await act("feb", "skip");
      await act("jan", "reopen");
      await act("jan", "finalize");
      await act("feb", "restore");
      expect(net()).toEqual([30_000, expected.net]);
      expect(februaryNotes()).toEqual([
        `Check the arrears for January 2027: the salary now gives 0, not ${expected.shown}.`,
      ]);
      await expect(act("feb", "finalize")).rejects.toThrow(
        "arrears need to be corrected or removed",
      );
      removeArrears();
      await act("feb", "finalize");
      expect(net()).toEqual([30_000, 30_000]);
    });

    it("adds them again when they are still owed", async () => {
      const { act, net, calculateFebruary } = twoMonths();
      await calculateFebruary();
      await act("feb", "skip");
      await act("feb", "restore");
      expect(net()).toEqual([25_000, 35_000]);
    });

    it("keeps a line Finance removed", async () => {
      const { act, net, calculateFebruary, removeArrears } = twoMonths();
      await calculateFebruary();
      removeArrears();
      await act("feb", "skip");
      await act("feb", "restore");
      expect(net()).toEqual([25_000, 30_000]);
    });
  });

  it.each(["reopen", "skip"] as const)(
    "does not %s it while a later payslip pays its arrears",
    async (action) => {
      const januaryRun = { ...february, id: "jan", periodMonth: 1 } as PayrollRunRow;
      const { tx, calls } = fakeTx({
        "payslip.findMany": () => [january],
        "payslipAdjustment.findFirst": (args) =>
          args.where?.arrearsFor === "2027-01"
            ? { payslip: { run: { periodYear: 2027, periodMonth: 2 } } }
            : null,
      });
      await expect(
        applyPayslipAction(tx, januaryRun, { action, payslipIds: ["p-jan"], actorUserId: "u1" }),
      ).rejects.toThrow("already on the February 2027 payslip");
      expect(calls["payslip.updateMany"]).toBeUndefined();
    },
  );
});

describe("arrears for a salary changed before payslips are published", () => {
  const owedWhenSalarySaved = (createdAt: string) => {
    const now = new Date();
    const [year, month] = [now.getUTCFullYear(), now.getUTCMonth() + 1];
    const { tx } = fakeTx({
      "organization.findUniqueOrThrow": () => ({ fiscalYearStartMonth: 4, timezone: "UTC" }),
      "membership.findFirst": () => member(),
      "employeeCompensation.findMany": () => [{ ...salary, createdAt: new Date(createdAt) }],
      "payslip.findMany": () => [
        {
          currency: "INR",
          finalizedAt: new Date("2026-06-28T00:00:00Z"),
          publishedAt: new Date("2026-06-30T00:00:00Z"),
          manualLopDays: 0,
          unpaidLeaveDates: {},
          tds: null,
          run: { periodYear: year, periodMonth: month },
          items: [{ section: "earning", label: "Basic", amount: 25_000 }],
        },
      ],
    });
    return estimateArrears(tx, "o1", "m1");
  };

  it("owes the difference when the salary was saved after finalizing", async () => {
    expect(await owedWhenSalarySaved("2026-06-29T00:00:00Z")).toMatchObject([{ amount: 5_000 }]);
  });

  it("owes nothing when the salary was saved before finalizing", async () => {
    expect(await owedWhenSalarySaved("2026-06-27T00:00:00Z")).toEqual([]);
  });
});

describe("TDS on a payroll run", () => {
  const high = { ...salary, lines: [{ ...salary.lines[0]!, annualAmount: 3_600_000 }] };
  const run = async (handlers: Record<string, Handler>) => {
    const { tx, calls } = fakeTx({
      ...februaryHandlers({ plans: [], paid: [] }),
      "employeeCompensation.findMany": (args) => (args.where?.membershipId ? [high] : []),
      "salaryComponent.findFirst": () => ({ tdsSettings: null }),
      "employeeTds.findMany": () => [
        {
          membershipId: "m1",
          taxYear: 2026,
          details: {
            ownPay: 0,
            ownTax: 0,
            previousCompany: null,
            previousPay: 0,
            previousTax: 0,
          },
        },
      ],
      ...handlers,
    });
    await calculateRun(tx, february, { actorUserId: "u1" });
    return calls["payslip.create"]![0]!.data as {
      tds: { paidIncome: number; withheld: number; months: number };
      notes: Array<{ code: string; message: string }>;
    };
  };

  it("counts finalized payslips and names the months that have none", async () => {
    const tdsId = salaryTdsId("o1");
    const slip = await run({
      "payslip.findMany": (args) =>
        (args.where?.status as { in?: string[] } | undefined)?.in?.includes("finalized")
          ? [
              {
                membershipId: "m1",
                run: { periodYear: 2027, periodMonth: 1 },
                items: [
                  { componentId: "basic", section: "earning", label: "Basic", amount: 300_000 },
                  {
                    componentId: tdsId,
                    section: "deduction",
                    label: "TDS (India)",
                    amount: 25_000,
                  },
                ],
              },
            ]
          : [],
    });
    expect(slip.tds).toMatchObject({ paidIncome: 300_000, withheld: 25_000, months: 2 });
    const missing = slip.notes.find((note) => note.code === "tds_missing_pay")!.message;
    expect(missing).toContain("April 2026");
    expect(missing).toContain("December 2026");
    expect(missing).not.toContain("January 2027");
  });

  it("deducts nothing while TDS (India) is off", async () => {
    const slip = await run({ "salaryComponent.findFirst": () => null });
    expect(slip.tds).toBeUndefined();
  });
});

describe("Billables reimbursements changed on a draft", () => {
  const change = (id: string, label: string, amount: number | null) => ({
    componentId: `provider:${id}`,
    section: "reimbursement",
    label,
    calculated: 0,
    amount,
  });
  const billables = (id: string, title: string, amount: number) => ({
    externalId: id,
    employeeEmail: "asha@example.test",
    expenseDate: "2027-02-03",
    details: {
      title,
      description: null,
      amount,
      currency: "INR",
      status: "Approved for Payment",
      payoutStatus: null,
    },
  });
  const handlers: Record<string, Handler> = {
    ...februaryHandlers({ plans: [] }),
    "organization.findUniqueOrThrow": () => ({
      fiscalYearStartMonth: 4,
      timezone: "Asia/Kolkata",
      reimbursementSettings: { source: "billables" },
      modules: [{ moduleId: "reimbursements" }],
    }),
    "billablesConnection.findUnique": () => ({
      organizationId: "o1",
      providerOrgId: "provider",
    }),
    "billablesClaim.findMany": () => [billables("1", "Taxi", 951), billables("2", "Hotel", 1_650)],
    "reimbursementClaim.updateMany": (args) => ({
      count: typeof args.where?.status === "object" ? 1 : 0,
    }),
  };

  it("does not reserve the one left out, and pays the typed amount for the other", async () => {
    const { tx, calls } = fakeTx({
      ...handlers,
      "payslip.findMany": (args) =>
        args.where?.runId
          ? [
              {
                id: "p1",
                membershipId: "m1",
                status: "draft",
                excludedComponentIds: ["provider:1"],
                lineChanges: [
                  change("1", "Reimbursement (Taxi)", null),
                  change("2", "Reimbursement (Hotel)", 1_500),
                ],
              },
            ]
          : [],
    });
    await calculateRun(tx, february, { actorUserId: "u1" });
    expect(calls["payslip.update"]?.at(-1)?.data).toMatchObject({
      reimbursementTotal: 1_500,
      lineChanges: [
        { ...change("1", "Reimbursement (Taxi)", null), calculated: 951 },
        { ...change("2", "Reimbursement (Hotel)", 1_500), calculated: 1_650 },
      ],
    });
    expect(calls["reimbursementClaim.create"]).toHaveLength(1);
    expect(calls["reimbursementClaim.create"]?.[0]?.data).toMatchObject({
      title: "Hotel",
      amountApproved: 1_650,
    });
  });
});

it("records the amount a payslip really paid for a Billables claim", async () => {
  const { tx, calls } = fakeTx({
    "payslip.findMany": () => [{ id: "p1", membershipId: "m1", status: "finalized" }],
    "reimbursementSettings.findUnique": () => ({ source: "billables" }),
    "membership.findMany": (args) =>
      (args.where?.organizationId as { not?: string })?.not ? [] : [member()],
    "billablesConnection.findUnique": () => ({ organizationId: "o1", providerOrgId: "provider" }),
    "billablesClaim.findMany": () => [
      {
        externalId: "2",
        employeeEmail: "asha@example.test",
        expenseDate: "2027-02-03",
        details: {
          title: "Hotel",
          description: null,
          amount: 1_650,
          currency: "INR",
          status: "Approved for Payment",
          payoutStatus: null,
        },
      },
    ],
    "reimbursementClaim.findMany": () => [
      {
        id: "c2",
        entityId: "o1",
        membershipId: "m1",
        status: "queued_for_payroll",
        payrollRecordId: "p1",
        billablesPayoutKey: "provider:2",
        currency: "INR",
        amountApproved: 1_650,
        category: { name: "Billables Reimbursement", taxable: false },
      },
    ],
    "payslipItem.findMany": (args) =>
      args.where?.sourceId ? [{ sourceId: "c2", amount: 1_500 }] : [],
  });
  await applyPayslipAction(tx, february, {
    action: "publish",
    payslipIds: ["p1"],
    actorUserId: "u1",
  });
  expect(calls["reimbursementClaim.update"]?.[0]?.data).toMatchObject({
    status: "paid",
    amountApproved: 1_500,
  });
});
