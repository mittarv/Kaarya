import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatFinanceNumber } from "./finance-money";
import {
  actionsForSelection,
  describeMonths,
  earlierDraftMonths,
  filterPayslipsByMonthRange,
  formatDays,
  formatMoney,
  formatPayslipMoney,
  hasPayslipRangeChanged,
  missingMonthsText,
  monthHasEnded,
  openPayrollMonths,
  anniversaryLine,
  editedRepeat,
  withStagedEdit,
  lawfulDeductionHint,
  parseLineAmount,
  changeableLineId,
  reimbursementDraftProblem,
  withLeftOutLines,
  monthlyAmount,
  parseAlertMonths,
  repeatLabel,
  runNextStep,
  staleAmong,
  staleTitle,
} from "./payroll";

describe("the next step on a payroll month", () => {
  const none = { draft: 0, finalized: 0, published: 0, skipped: 0 };
  const step = (over: Partial<Parameters<typeof runNextStep>[0]>) =>
    runNextStep({ counts: none, staleDrafts: 0, periodLocked: false, monthEnded: true, ...over });

  it("finalizes, then publishes, then locks", () => {
    assert.equal(step({ counts: { ...none, draft: 2, finalized: 1 } }), "finalize");
    assert.equal(step({ counts: { ...none, finalized: 3, published: 1 } }), "publish");
    assert.equal(step({ counts: { ...none, published: 5, skipped: 1 } }), "lock");
  });

  it("has nothing to push while drafts are out of date", () => {
    assert.equal(step({ counts: { ...none, draft: 2 }, staleDrafts: 1 }), null);
  });

  it("does not offer to lock a running, locked or empty month", () => {
    assert.equal(step({ counts: { ...none, published: 5 }, monthEnded: false }), null);
    assert.equal(step({ counts: { ...none, published: 5 }, periodLocked: true }), null);
    assert.equal(step({ counts: none }), null);
  });
});

describe("out-of-date drafts", () => {
  it("counts them in the title", () => {
    assert.equal(staleTitle(1), "1 draft is out of date");
    assert.equal(staleTitle(2), "2 drafts are out of date");
  });

  it("warns only about the ones being finalized", () => {
    const draft = (payslipId: string) => ({ payslipId, name: payslipId, reasons: ["Why"] });
    assert.deepEqual(staleAmong([draft("varsha"), draft("ravi")], ["ravi", "asha"]), [
      draft("ravi"),
    ]);
  });
});

describe("actionsForSelection", () => {
  it("offers only actions every selected payslip can take", () => {
    assert.deepEqual(actionsForSelection(["draft"]), ["finalize", "skip"]);
    assert.deepEqual(actionsForSelection(["finalized"]), ["reopen", "skip", "publish"]);
    assert.deepEqual(actionsForSelection(["draft", "finalized"]), ["skip"]);
    assert.deepEqual(actionsForSelection(["skipped"]), ["restore"]);
    assert.deepEqual(actionsForSelection(["published"]), []);
    assert.deepEqual(actionsForSelection([]), []);
  });
});

describe("openPayrollMonths", () => {
  it("lists the current month first and skips months that already have a payroll", () => {
    const months = openPayrollMonths("2026-01-20", [{ year: 2025, month: 12 }], 4);
    assert.deepEqual(
      months.map((m) => m.label),
      ["January 2026", "November 2025", "October 2025"],
    );
  });
});

describe("formatting", () => {
  it("rounds displayed money to whole units with currency-specific grouping", () => {
    assert.equal(formatMoney(123456.49, "INR"), "₹1,23,456");
    assert.equal(formatMoney(123456.5, "INR"), "₹1,23,457");
    assert.equal(formatMoney(123456.51, "INR"), "₹1,23,457");
    assert.equal(formatMoney(-1250.5, "INR"), "-₹1,251");
    assert.equal(formatMoney(-0.49, "INR"), "₹0");
    assert.equal(formatFinanceNumber("1250.50", "INR"), "1,251");
    assert.equal(formatFinanceNumber("0.49", "INR"), "0");
  });

  it("keeps half-day values", () => {
    assert.equal(formatDays(28.5), "28.5");
    assert.equal(formatDays(30), "30");
  });
});

describe("monthHasEnded", () => {
  it("allows locking only once the month is over", () => {
    assert.equal(monthHasEnded(2026, 10, "2026-10-31"), false);
    assert.equal(monthHasEnded(2026, 10, "2026-11-01"), true);
    assert.equal(monthHasEnded(2026, 9, ""), false);
  });
});

describe("filterPayslipsByMonthRange", () => {
  const sample = [
    { id: "dec", period: { year: 2025, month: 12 } },
    { id: "jan", period: { year: 2026, month: 1 } },
    { id: "mar", period: { year: 2026, month: 3 } },
    { id: "jun", period: { year: 2026, month: 6 } },
  ];

  it("filters payslips inclusively between From and To calendar months", () => {
    const res = filterPayslipsByMonthRange(sample, "2026-01", "2026-03");
    assert.equal(res.invalidRange, false);
    assert.deepEqual(
      res.items.map((item) => item.id),
      ["jan", "mar"],
    );
  });

  it("supports open-ended bounds when one side is cleared", () => {
    assert.deepEqual(
      filterPayslipsByMonthRange(sample, "", "2026-01").items.map((i) => i.id),
      ["dec", "jan"],
    );
    assert.deepEqual(
      filterPayslipsByMonthRange(sample, "2026-03", "").items.map((i) => i.id),
      ["mar", "jun"],
    );
  });

  it("flags invalid range when From is after To", () => {
    const res = filterPayslipsByMonthRange(sample, "2026-06", "2026-02");
    assert.equal(res.invalidRange, true);
    assert.deepEqual(res.items, []);
  });

  it("shows reset filter only after either calendar month diverges from default range", () => {
    const initial = { from: "2026-01", to: "2026-12" };
    assert.equal(hasPayslipRangeChanged("2026-01", "2026-12", initial), false);
    assert.equal(hasPayslipRangeChanged("2026-05", "2026-12", initial), true);
    assert.equal(hasPayslipRangeChanged("2026-01", "2026-10", initial), true);
  });
});

describe("formatPayslipMoney", () => {
  it("shows paise on payslip lines", () => {
    assert.equal(formatPayslipMoney(11667, "INR"), "₹11,667.00");
    assert.equal(formatPayslipMoney(8333.5, "INR"), "₹8,333.50");
    assert.equal(formatPayslipMoney(null, "INR"), "—");
  });
});

describe("anniversaryLine", () => {
  it("names the person, the months of service and the day", () => {
    assert.equal(
      anniversaryLine({ membershipId: "m1", name: "Asha Rao", months: 12, on: "2026-11-23" }),
      "Asha Rao · 12 months on 23 Nov",
    );
  });
});

describe("parseAlertMonths", () => {
  it("reads whole months separated by commas, sorted and without repeats", () => {
    assert.deepEqual(parseAlertMonths("24, 12,14 ,12"), [12, 14, 24]);
  });

  it("reads an empty box as no alerts", () => {
    assert.deepEqual(parseAlertMonths("  "), []);
  });

  it("refuses anything that is not a whole month from 1 to 600", () => {
    assert.equal(parseAlertMonths("12, abc"), null);
    assert.equal(parseAlertMonths("0"), null);
    assert.equal(parseAlertMonths("1.5"), null);
    assert.equal(parseAlertMonths("601"), null);
  });
});

describe("editing a repeating item", () => {
  const recovered = { instalment: 3, instalments: 4, totalMonths: 6 };

  it("edits the monthly amount, not the total recovered at exit", () => {
    assert.equal(monthlyAmount({ amount: 8000, repeat: recovered }), 2000);
    assert.equal(monthlyAmount({ amount: 2000, repeat: null }), 2000);
  });

  // Both pencils (Adjust payslip and the payslip line) open the form from this item.
  it("reopens a final-settlement item per month, with or without an unsaved edit", () => {
    const saved = { id: "a1", kind: "deduction" as const, label: "Laptop", amount: 8000 };
    const form = (item: { amount: number; repeat?: typeof recovered | null }) => [
      monthlyAmount({ amount: item.amount, repeat: item.repeat ?? null }),
      item.repeat?.totalMonths,
    ];
    assert.deepEqual(
      form(withStagedEdit({ ...saved, repeat: recovered }, undefined, true)),
      [2000, 6],
    );
    const edit = { kind: "deduction" as const, label: "Laptop", amount: 1500, months: 8 };
    const staged = withStagedEdit({ ...saved, repeat: recovered }, edit, true);
    assert.equal(staged.amount, 9000);
    assert.deepEqual(form(staged), [1500, 8]);
    assert.equal(withStagedEdit({ ...saved, repeat: null }, edit, true).amount, 1500);
  });

  it("shows the new total of months", () => {
    assert.deepEqual(
      editedRepeat(
        { instalment: 3, instalments: 1, totalMonths: 6 },
        { kind: "deduction", amount: 2000, months: 8 },
        false,
      ),
      { amount: 2000, repeat: { instalment: 3, instalments: 1, totalMonths: 8 } },
    );
  });

  it("recovers the new remainder in a final settlement, for deductions only", () => {
    assert.deepEqual(
      editedRepeat(recovered, { kind: "deduction", amount: 2000, months: 8 }, true),
      { amount: 12000, repeat: { instalment: 3, instalments: 6, totalMonths: 8 } },
    );
    assert.equal(
      editedRepeat(recovered, { kind: "earning", amount: 2000, months: 8 }, true).amount,
      2000,
    );
  });
});

describe("repeatLabel", () => {
  it("names this month's instalment", () => {
    assert.equal(repeatLabel({ instalment: 2, instalments: 1, totalMonths: 6 }), "2 of 6");
  });

  it("names the instalments recovered together at exit", () => {
    assert.equal(repeatLabel({ instalment: 3, instalments: 4, totalMonths: 6 }), "3–6 of 6");
  });
});

describe("months a salary covers without a payslip", () => {
  const months = (closed: string[], open: string[] = []) => [
    ...closed.map((month) => ({ month, label: "", closed: true })),
    ...open.map((month) => ({ month, label: "", closed: false })),
  ];

  it("joins months in a row and says each year once", () => {
    assert.equal(describeMonths(["2026-04"]), "April 2026");
    assert.equal(describeMonths(["2026-04", "2026-05"]), "April and May 2026");
    assert.equal(describeMonths(["2026-04", "2026-05", "2026-06"]), "April to June 2026");
    assert.equal(
      describeMonths(["2026-04", "2026-05", "2026-06", "2026-09", "2026-11"]),
      "April to June, September and November 2026",
    );
    assert.equal(
      describeMonths(["2026-11", "2026-12", "2027-01"]),
      "November 2026 to January 2027",
    );
    assert.equal(describeMonths(["2025-12", "2026-02"]), "December 2025 and February 2026");
  });

  it("says which closed payrolls reopen", () => {
    assert.deepEqual(
      missingMonthsText("Varsha", months(["2026-04", "2026-05", "2026-06"], ["2026-07"])),
      {
        title: "Varsha has no payslip for April to July 2026.",
        reopens:
          "April to June 2026 are closed. Adding them reopens those payrolls for their payslip only; attendance and leave stay locked.",
      },
    );
    assert.equal(
      missingMonthsText("Varsha", months(["2026-04"])).reopens,
      "April 2026 is closed. Adding them reopens that payroll for their payslip only; attendance and leave stay locked.",
    );
    assert.equal(missingMonthsText("Varsha", months([], ["2026-04"])).reopens, null);
  });
});

describe("earlierDraftMonths", () => {
  const run = (year: number, month: number, draft: number) => ({ year, month, counts: { draft } });
  it("names only earlier payrolls with a draft, oldest first", () => {
    const runs = [run(2026, 6, 1), run(2026, 5, 0), run(2026, 4, 2), run(2025, 12, 1)];
    assert.deepEqual(earlierDraftMonths(runs, run(2026, 5, 1)), ["2025-12", "2026-04"]);
    assert.deepEqual(earlierDraftMonths(runs, run(2025, 12, 1)), []);
  });
});

describe("changing one payslip line", () => {
  it("reads only amounts the payslip can save", () => {
    assert.equal(parseLineAmount(" 1200.50 "), 1200.5);
    for (const text of ["", "0", "-5", "1.234", "1,200", "abc", "1e3", "200000000"])
      assert.equal(parseLineAmount(text), null, text);
  });

  it("lists lines left out after the ones paid, in their own section", () => {
    const basic = { id: "i1", section: "earning", label: "Basic" } as never;
    const food = {
      componentId: "food",
      section: "earning" as const,
      label: "Food Allowance",
      calculated: 5000,
      amount: null,
    };
    const changes = [food, { ...food, componentId: "pf", label: "PF", amount: 10 }];
    const lines = withLeftOutLines([basic], "earning", changes);
    assert.deepEqual(
      lines.map((line) => [line.label, line.leftOut ?? false]),
      [
        ["Basic", false],
        ["Food Allowance", true],
      ],
    );
    assert.equal(withLeftOutLines([basic], "deduction", changes).length, 0);
  });

  it("lets only salary, tax and Billables lines carry a change", () => {
    const line = (source: string, section: string, componentId: string | null) =>
      changeableLineId({ source, section, componentId } as never);
    assert.equal(line("structure", "earning", "basic"), "basic");
    assert.equal(line("payroll", "deduction", "pt"), "pt");
    assert.equal(line("reimbursement", "reimbursement", "b:1"), "b:1");
    assert.equal(line("reimbursement", "reimbursement", null), null);
    assert.equal(line("structure", "employer_contribution", "pf"), null);
    assert.equal(line("adjustment", "earning", null), null);
    const taxi = {
      componentId: "b:1",
      section: "reimbursement" as const,
      label: "Reimbursement (Taxi)",
      calculated: 951,
      amount: null,
    };
    const [leftOut] = withLeftOutLines([], "reimbursement", [taxi]);
    assert.equal(changeableLineId(leftOut!), "b:1");
  });

  it("asks for a reason when a reimbursement pays less than its claim, and never more", () => {
    assert.equal(reimbursementDraftProblem({ amount: "1500", reason: "Not covered" }, 1650), null);
    assert.equal(reimbursementDraftProblem({ amount: "1650" }, 1650), null);
    assert.equal(reimbursementDraftProblem({ amount: "1500", reason: " " }, 1650), "reason");
    assert.equal(reimbursementDraftProblem({ amount: "1700", reason: "Extra" }, 1650), "amount");
    assert.equal(reimbursementDraftProblem({ amount: "", reason: "x" }, 1650), "amount");
  });

  it("warns only about deductions the law sets", () => {
    assert.match(lawfulDeductionHint("TDS (India)")!, /whole year/);
    for (const label of ["Professional Tax", "Employee PF", "ESI"])
      assert.match(lawfulDeductionHint(label)!, /set by law/, label);
    assert.equal(lawfulDeductionHint("Health Insurance"), null);
  });
});
