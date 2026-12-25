import { describe, expect, it } from "vitest";
import {
  blockingNotes,
  canApply,
  earlierStints,
  fiscalStartMonth,
  isHalfDayStep,
  maskAccountNumber,
  periodLabel,
  payStartDate,
  periodLockFor,
  periodHasEnded,
  periodOpenForPayroll,
  isFinalSettlement,
  stintForPeriod,
  toCsv,
  unpaidLeaveByDate,
} from "./payroll-run.rules.js";

describe("the lock covering a payroll month", () => {
  const month = { start: "2026-12-01", end: "2026-12-31" };
  const lock = (start: string, end: string) => ({
    id: start,
    periodName: `${start} to ${end}`,
    startDate: new Date(`${start}T00:00:00.000Z`),
    endDate: new Date(`${end}T00:00:00.000Z`),
  });

  it("is the month's own only when the dates match exactly", () => {
    expect(periodLockFor([lock("2026-12-01", "2026-12-31")], month)).toEqual({
      id: "2026-12-01",
      periodName: "2026-12-01 to 2026-12-31",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      coversMonth: true,
    });
    expect(periodLockFor([lock("2026-11-26", "2026-12-25")], month)?.coversMonth).toBe(false);
    expect(
      periodLockFor([lock("2026-12-01", "2026-12-15"), lock("2026-12-16", "2026-12-31")], month)
        ?.coversMonth,
    ).toBe(false);
  });

  it("is nothing when no lock touches the month", () => {
    expect(periodLockFor([lock("2026-10-01", "2026-11-30")], month)).toBeNull();
  });
});

describe("employment stints", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  it("lists earlier stints oldest first", () => {
    expect(
      earlierStints([
        { startedOn: day("2025-03-01"), endedOn: day("2025-12-31") },
        { startedOn: null, endedOn: day("2024-06-30") },
      ]),
    ).toEqual([
      { from: null, to: "2024-06-30" },
      { from: "2025-03-01", to: "2025-12-31" },
    ]);
  });

  it("picks the stint a month falls in, latest first", () => {
    const stints = [
      { from: "2024-01-01", to: "2026-08-15" },
      { from: "2026-08-25", to: null },
    ];
    expect(stintForPeriod(stints, { start: "2026-07-01", end: "2026-07-31" })?.to).toBe(
      "2026-08-15",
    );
    expect(stintForPeriod(stints, { start: "2026-08-01", end: "2026-08-31" })?.to).toBeNull();
    expect(
      stintForPeriod([{ from: "2024-01-01", to: "2025-01-31" }], {
        start: "2026-03-01",
        end: "2026-03-31",
      }),
    ).toBeNull();
  });
});

describe("payslip transitions", () => {
  it("only moves payslips along the allowed paths", () => {
    expect(canApply("finalize", "draft")).toBe(true);
    expect(canApply("finalize", "finalized")).toBe(false);
    expect(canApply("publish", "finalized")).toBe(true);
    expect(canApply("publish", "draft")).toBe(false);
    expect(canApply("reopen", "finalized")).toBe(true);
    expect(canApply("reopen", "published")).toBe(false);
    expect(canApply("skip", "draft")).toBe(true);
    expect(canApply("skip", "published")).toBe(false);
    expect(canApply("restore", "skipped")).toBe(true);
    expect(canApply("restore", "draft")).toBe(false);
  });
});

describe("payroll periods", () => {
  it("allows the current and earlier months only", () => {
    expect(periodOpenForPayroll(2026, 10, "2026-10-13")).toBe(true);
    expect(periodOpenForPayroll(2026, 9, "2026-10-13")).toBe(true);
    expect(periodOpenForPayroll(2025, 12, "2026-10-13")).toBe(true);
    expect(periodOpenForPayroll(2026, 11, "2026-10-13")).toBe(false);
    expect(periodOpenForPayroll(2027, 1, "2026-10-13")).toBe(false);
  });

  it("treats a month as ended only after its last day", () => {
    expect(periodHasEnded(2026, 10, "2026-10-31")).toBe(false);
    expect(periodHasEnded(2026, 10, "2026-11-01")).toBe(true);
    expect(periodHasEnded(2025, 12, "2026-01-01")).toBe(true);
    expect(periodHasEnded(2026, 11, "2026-10-13")).toBe(false);
  });

  it("labels periods and defaults the fiscal year to April", () => {
    expect(periodLabel(2026, 10)).toBe("October 2026");
    expect(fiscalStartMonth(null)).toBe(4);
    expect(fiscalStartMonth(1)).toBe(1);
    expect(fiscalStartMonth(13)).toBe(4);
  });
});

describe("unpaidLeaveByDate", () => {
  const workingDays = [1, 2, 3, 4, 5];

  it("skips weekends and holidays and counts half days", () => {
    const days = unpaidLeaveByDate(
      [
        // Fri 2 Oct holiday, Sat/Sun off, half day on Tue 6 Oct.
        { startDate: "2026-10-01", endDate: "2026-10-06", startHalfDay: null, endHalfDay: "am" },
      ],
      { holidays: new Set(["2026-10-02"]), workingDays },
    );
    expect([...days.entries()]).toEqual([
      ["2026-10-01", 1],
      ["2026-10-05", 1],
      ["2026-10-06", 0.5],
    ]);
  });

  it("never counts more than one day for overlapping halves", () => {
    const days = unpaidLeaveByDate(
      [
        { startDate: "2026-10-07", endDate: "2026-10-07", startHalfDay: "am", endHalfDay: null },
        { startDate: "2026-10-07", endDate: "2026-10-07", startHalfDay: "pm", endHalfDay: null },
        { startDate: "2026-10-07", endDate: "2026-10-08", startHalfDay: null, endHalfDay: null },
      ],
      { holidays: new Set(), workingDays },
    );
    expect(days.get("2026-10-07")).toBe(1);
    expect(days.get("2026-10-08")).toBe(1);
  });
});

describe("formatting helpers", () => {
  it("masks bank accounts to the last four digits", () => {
    expect(maskAccountNumber("123456789012")).toBe("XXXX9012");
    expect(maskAccountNumber("12 34")).toBe("1234");
    expect(maskAccountNumber(null)).toBeNull();
  });

  it("accepts loss-of-pay days in half-day steps", () => {
    expect(isHalfDayStep(1.5)).toBe(true);
    expect(isHalfDayStep(2)).toBe(true);
    expect(isHalfDayStep(1.25)).toBe(false);
  });

  it("escapes CSV cells and neutralises spreadsheet formulas", () => {
    expect(
      toCsv([
        ["Name", "Net"],
        ['Rao, "Ravi"', -1200.5],
        ["=SUM(A1)", "+91"],
      ]),
    ).toBe('Name,Net\r\n"Rao, ""Ravi""",-1200.5\r\n\'=SUM(A1),\'+91');
  });
});

describe("payStartDate", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  it("starts pay from the rejoining date for a rehire, keeping tenure on joinedOn", () => {
    expect(payStartDate({ joinedOn: day("2022-04-01"), rejoinedOn: day("2026-09-15") })).toBe(
      "2026-09-15",
    );
    expect(payStartDate({ joinedOn: day("2022-04-01"), rejoinedOn: null })).toBe("2022-04-01");
    expect(payStartDate({ joinedOn: null, rejoinedOn: day("2026-09-15") })).toBe("2026-09-15");
    expect(payStartDate({ joinedOn: null, rejoinedOn: null })).toBeNull();
  });
});

describe("blockingNotes", () => {
  it("returns only the notes that stop a payslip from being finalized", () => {
    expect(
      blockingNotes([
        { code: "payroll_deduction_failed" },
        { code: "unpaid_leave" },
        { code: "negative_net_pay" },
        { code: "professional_tax_state_missing" },
        { code: "arrears_outdated" },
      ]),
    ).toEqual([
      "payroll_deduction_failed",
      "negative_net_pay",
      "professional_tax_state_missing",
      "arrears_outdated",
    ]);
  });
});

describe("isFinalSettlement", () => {
  const december = { start: "2026-12-01", end: "2026-12-31" };

  it("is true only when the last working day falls inside the payroll month", () => {
    expect(isFinalSettlement("2026-12-01", december)).toBe(true);
    expect(isFinalSettlement("2026-12-18", december)).toBe(true);
    expect(isFinalSettlement("2026-12-31", december)).toBe(true);
    expect(isFinalSettlement("2026-11-30", december)).toBe(false);
    expect(isFinalSettlement("2027-01-01", december)).toBe(false);
    expect(isFinalSettlement(null, december)).toBe(false);
    expect(isFinalSettlement("2026-12-18", december, true)).toBe(false);
  });
});
