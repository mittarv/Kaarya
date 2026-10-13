import { describe, expect, it } from "vitest";
import { todayInTimeZone } from "../../lib/date-only.js";
import {
  computeBalance,
  cyclesMissingOpening,
  leaveCycleFor,
  type CycleLedgerRow,
} from "./leave-cycle.js";

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const row = (
  entryType: string,
  amount: string,
  effectiveFrom: string | null,
  createdAt: string = effectiveFrom ?? "2026-01-01",
): CycleLedgerRow => ({
  entryType,
  amount,
  effectiveFrom: effectiveFrom ? day(effectiveFrom) : null,
  createdAt: day(createdAt),
});

// Ravi joined 10 Aug 2024: leave years run 10 Aug to 9 Aug.
const JOINED = "2024-08-10";
const cycle = (date: string) => leaveCycleFor(JOINED, date)!;
const FIRST = cycle("2025-01-01"); // 2024-08-10 .. 2025-08-09
const SECOND = cycle("2026-01-01"); // 2025-08-10 .. 2026-08-09
const THIRD = cycle("2026-10-09"); // 2026-08-10 .. 2027-08-09

const balance = (
  rows: CycleLedgerRow[],
  target = SECOND,
  options: Partial<Parameters<typeof computeBalance>[0]> = {},
) =>
  computeBalance({
    rows,
    pending: [],
    joinedOn: JOINED,
    cycle: target,
    carryForward: false,
    maxCarryForward: null,
    compOff: false,
    ...options,
  });

describe("leaveCycleFor", () => {
  it("runs from the joining anniversary to the day before the next", () => {
    expect(FIRST).toEqual({ start: "2024-08-10", end: "2025-08-09" });
    expect(SECOND).toEqual({ start: "2025-08-10", end: "2026-08-09" });
    expect(THIRD).toEqual({ start: "2026-08-10", end: "2027-08-09" });
  });

  it("starts the new leave year on the anniversary itself", () => {
    expect(leaveCycleFor(JOINED, "2026-08-10")?.start).toBe("2026-08-10");
    expect(leaveCycleFor(JOINED, "2026-08-09")?.start).toBe("2025-08-10");
  });

  it("renews a 29 February joiner on 28 February outside leap years", () => {
    expect(leaveCycleFor("2024-02-29", "2025-02-27")).toEqual({
      start: "2024-02-29",
      end: "2025-02-27",
    });
    expect(leaveCycleFor("2024-02-29", "2025-02-28")).toEqual({
      start: "2025-02-28",
      end: "2026-02-27",
    });
    expect(leaveCycleFor("2024-02-29", "2028-02-28")).toEqual({
      start: "2027-02-28",
      end: "2028-02-28",
    });
    expect(leaveCycleFor("2024-02-29", "2028-02-29")).toEqual({
      start: "2028-02-29",
      end: "2029-02-27",
    });
  });

  it("has no leave year before the joining date", () => {
    expect(leaveCycleFor("2026-11-01", "2026-10-31")).toBeNull();
    expect(leaveCycleFor("2026-11-01", "2026-11-01")).toEqual({
      start: "2026-11-01",
      end: "2027-10-31",
    });
  });

  it("falls back to the calendar year without a joining date", () => {
    expect(leaveCycleFor(null, "2026-10-09")).toEqual({ start: "2026-01-01", end: "2026-12-31" });
  });

  it("reads today in the organization's timezone", () => {
    // 20:00 UTC on 9 Aug is already 10 Aug in India, so the new leave year has started there.
    const instant = new Date("2026-08-09T20:00:00.000Z");
    expect(todayInTimeZone("Asia/Kolkata", instant)).toBe("2026-08-10");
    expect(todayInTimeZone("America/Toronto", instant)).toBe("2026-08-09");
    expect(leaveCycleFor(JOINED, todayInTimeZone("Asia/Kolkata", instant))).toEqual(THIRD);
  });
});

describe("computeBalance", () => {
  it("grants the allowance once per leave year and subtracts what was used", () => {
    const result = balance([
      row("opening", "15.00", SECOND.start),
      row("request_debit", "-3.00", "2025-09-01"),
    ]);
    expect(result).toMatchObject({
      entitlement: "15.00",
      balance: "12.00",
      used: "3.00",
      available: "12.00",
      carriedForward: "0.00",
    });
  });

  it("counts one grant when old 1 January rows share a leave year with an anniversary grant", () => {
    const rows = [
      row("opening", "15.00", "2025-01-01"),
      row("opening", "15.00", "2026-01-01"),
      row("opening", "15.00", SECOND.start, "2026-10-01"),
    ];
    expect(balance(rows).balance).toBe("15.00");
  });

  it("does not grant twice after HR moves the joining date", () => {
    // Grants written for 1 Jan and 10 Aug 2025 both fall in the year that now starts 15 Dec 2024.
    const rows = [row("opening", "15.00", "2025-01-01"), row("opening", "15.00", "2025-08-10")];
    const moved = leaveCycleFor("2024-12-15", "2025-09-01")!;
    expect(moved).toEqual({ start: "2024-12-15", end: "2025-12-14" });
    expect(balance(rows, moved, { joinedOn: "2024-12-15" }).balance).toBe("15.00");
  });

  it("carries unused days up to the cap", () => {
    const rows = [
      row("opening", "15.00", FIRST.start),
      row("request_debit", "-3.00", "2025-03-03"),
      row("opening", "15.00", SECOND.start),
    ];
    const capped = balance(rows, SECOND, { carryForward: true, maxCarryForward: 5 });
    expect(capped).toMatchObject({ carriedForward: "5.00", balance: "20.00" });
    const uncapped = balance(rows, SECOND, { carryForward: true });
    expect(uncapped).toMatchObject({ carriedForward: "12.00", balance: "27.00" });
  });

  it("lets unused days lapse when carry forward is off", () => {
    const rows = [row("opening", "15.00", FIRST.start), row("opening", "15.00", SECOND.start)];
    expect(balance(rows)).toMatchObject({ carriedForward: "0.00", balance: "15.00" });
  });

  it("carries nothing from a negative previous year", () => {
    const rows = [
      row("opening", "2.00", FIRST.start),
      row("request_debit", "-5.00", "2025-03-03"),
      row("opening", "15.00", SECOND.start),
    ];
    expect(balance(rows, SECOND, { carryForward: true })).toMatchObject({
      carriedForward: "0.00",
      balance: "15.00",
    });
  });

  it("updates the carry when last year's leave is cancelled later", () => {
    const rows = [
      row("opening", "15.00", FIRST.start),
      row("request_debit", "-3.00", "2025-03-03"),
      row("opening", "15.00", SECOND.start),
    ];
    expect(balance(rows, SECOND, { carryForward: true }).carriedForward).toBe("12.00");
    rows.push(row("request_credit", "3.00", "2025-03-03", "2025-09-01"));
    expect(balance(rows, SECOND, { carryForward: true })).toMatchObject({
      carriedForward: "15.00",
      balance: "30.00",
    });
  });

  it("uses a stored carry row instead of deriving another", () => {
    const rows = [
      row("opening", "15.00", FIRST.start),
      row("opening", "15.00", SECOND.start),
      row("carry_forward", "7.00", "2026-01-01"),
    ];
    expect(balance(rows, SECOND, { carryForward: true, maxCarryForward: 5 })).toMatchObject({
      carriedForward: "7.00",
      balance: "22.00",
    });
  });

  it("holds pending leave only in the leave year it starts in", () => {
    const rows = [row("opening", "15.00", SECOND.start), row("opening", "15.00", THIRD.start)];
    const pending = [{ startDate: day("2026-09-01"), dayCount: "2.00" }];
    expect(balance(rows, SECOND, { pending })).toMatchObject({
      pending: "0.00",
      available: "15.00",
    });
    expect(balance(rows, THIRD, { pending })).toMatchObject({
      pending: "2.00",
      available: "13.00",
    });
  });

  it("charges leave that crosses the anniversary to the year it starts in", () => {
    const rows = [
      row("opening", "15.00", SECOND.start),
      row("request_debit", "-4.00", "2026-08-07"),
      row("opening", "15.00", THIRD.start),
    ];
    expect(balance(rows, SECOND).used).toBe("4.00");
    expect(balance(rows, THIRD).used).toBe("0.00");
  });

  it("anchors adjustments by effective date, else the day they were made", () => {
    const rows = [
      row("opening", "15.00", SECOND.start),
      row("adjustment", "2.00", null, "2026-03-01"),
      row("adjustment", "-1.00", "2026-08-20", "2026-03-01"),
    ];
    expect(balance(rows, SECOND)).toMatchObject({ adjusted: "2.00", balance: "17.00" });
  });

  it("has no balance before the joining date", () => {
    expect(balance([row("opening", "15.00", "2026-01-01")], SECOND, { cycle: null })).toMatchObject(
      { balance: "0.00", available: "0.00" },
    );
  });

  it("keeps comp-off as an all-time balance", () => {
    const rows = [
      row("comp_off", "1.00", "2026-12-20", "2026-12-21"),
      row("request_debit", "-1.00", "2026-12-28", "2026-12-22"),
      row("comp_off", "1.00", "2027-01-05"),
    ];
    const pending = [{ startDate: day("2028-01-02"), dayCount: "0.50" }];
    expect(balance(rows, THIRD, { compOff: true, pending })).toMatchObject({
      balance: "1.00",
      used: "1.00",
      pending: "0.50",
      available: "0.50",
    });
  });
});

describe("cyclesMissingOpening", () => {
  it("fills every leave year from the earliest ledger row to the target", () => {
    const missing = cyclesMissingOpening({
      rows: [row("opening", "15.00", "2025-01-01")],
      joinedOn: JOINED,
      lastWorkingDay: null,
      target: THIRD,
    });
    expect(missing).toEqual([SECOND, THIRD]);
  });

  it("only opens the target year when there is no ledger yet", () => {
    expect(
      cyclesMissingOpening({ rows: [], joinedOn: JOINED, lastWorkingDay: null, target: THIRD }),
    ).toEqual([THIRD]);
  });

  it("treats grants dated before the joining date as the first year's", () => {
    const first = leaveCycleFor("2025-03-15", "2025-06-01")!;
    expect(
      cyclesMissingOpening({
        rows: [row("opening", "15.00", "2025-01-01")],
        joinedOn: "2025-03-15",
        lastWorkingDay: null,
        target: first,
      }),
    ).toEqual([]);
  });

  it("opens nothing after the last working day", () => {
    expect(
      cyclesMissingOpening({
        rows: [row("opening", "15.00", FIRST.start), row("opening", "15.00", SECOND.start)],
        joinedOn: JOINED,
        lastWorkingDay: "2026-07-01",
        target: THIRD,
      }),
    ).toEqual([]);
  });

  it("only fills the years a moved joining date left without a grant", () => {
    const moved = "2024-08-20";
    expect(
      cyclesMissingOpening({
        rows: [row("opening", "15.00", "2025-08-10"), row("opening", "15.00", "2026-08-10")],
        joinedOn: moved,
        lastWorkingDay: null,
        target: leaveCycleFor(moved, "2026-10-09")!,
      }),
    ).toEqual([{ start: "2026-08-20", end: "2027-08-19" }]);
  });
});
