import { formatDay } from "../notifications/events/format.js";

/**
 * The balance of a leave type once someone's employee type has changed. All figures are in the
 * same unit. `balance` already has every approved day taken off; `bookedFrom` is the part of those
 * on or after the change, which still counts when the balance starts again.
 */
export const leaveAfterChange = (input: {
  treatment: "carry" | "reset";
  balance: number;
  /** Null when the old type did not have this leave. */
  oldDays: number | null;
  newDays: number;
  bookedFrom: number;
  carryForward: boolean;
  maxCarryForward: number | null;
}) => {
  if (input.treatment === "reset" || input.oldDays === null || !input.carryForward) {
    return input.newDays - input.bookedFrom;
  }
  if (input.maxCarryForward === null) return input.balance;
  return Math.min(input.balance + input.bookedFrom, input.maxCarryForward) - input.bookedFrom;
};

export const TYPE_LOCKED_MESSAGE = "Use Change employee type, so the date and history are kept.";

/** Whether a plain edit would replace a type that is already set. "User" and "Employee" mean unset. */
export const replacesType = (current: string | null, next: string | null | undefined) =>
  next !== undefined &&
  Boolean(current) &&
  !["user", "employee"].includes(current!.trim().toLowerCase()) &&
  (next?.trim() || null) !== current!.trim();

const nextDay = (day: string) =>
  new Date(Date.parse(`${day}T00:00:00.000Z`) + 86_400_000).toISOString().slice(0, 10);

/** Why the change cannot start on that day, with the earliest day it can, or null. */
export const changeDateProblem = (input: {
  effectiveOn: string;
  today: string;
  firstDayHere: string | null;
  leaveYearStart: string | null;
  /** Last day already paid on a finalized payslip. */
  lastSettledDay: string | null;
  lastChangeOn: string | null;
}) => {
  const limits = [
    { from: input.firstDayHere, why: "That is their first day here." },
    {
      from: input.effectiveOn < input.today ? input.leaveYearStart : null,
      why: "That is when their current leave year started.",
    },
    {
      from: input.lastSettledDay && nextDay(input.lastSettledDay),
      why: "The days before it are already paid.",
    },
    {
      from: input.lastChangeOn && nextDay(input.lastChangeOn),
      why: "Their type last changed the day before.",
    },
  ].flatMap(({ from, why }) => (from ? [{ from, why }] : []));
  const latest = limits.toSorted((a, b) => (a.from < b.from ? 1 : -1))[0];
  return latest && input.effectiveOn < latest.from
    ? `Choose ${formatDay(latest.from)} or later. ${latest.why}`
    : null;
};
