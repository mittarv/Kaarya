import type { LeaveRequest } from "./types";
import { formatDmy } from "./dates";
import { formatDateTime12 } from "./shift-time";

export type DateRange = { from: string; to: string };

export type Period =
  "today" | "last7" | "week" | "month" | "next30" | "last30" | "year" | "any" | "custom";

export const LEAVE_TYPE_COLORS = [
  "#315c9b",
  "#0f766e",
  "#6554a4",
  "#a6532a",
  "#a33d63",
  "#627a3a",
  "#36718f",
];

const pad = (n: number) => String(n).padStart(2, "0");

export const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const fromIso = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
};

export const addDays = (iso: string, days: number) => {
  const d = fromIso(iso);
  d.setDate(d.getDate() + days);
  return toIso(d);
};

export const monthRange = (month: string): DateRange => {
  const [y, m] = month.split("-").map(Number);
  return {
    from: toIso(new Date(y ?? 1970, (m ?? 1) - 1, 1)),
    to: toIso(new Date(y ?? 1970, m ?? 1, 0)),
  };
};

export const shiftMonth = (month: string, delta: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y ?? 1970, (m ?? 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

/** `null` means no date limit. */
export const periodRange = (period: Period, today: string, custom: DateRange): DateRange | null => {
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "last7":
      return { from: addDays(today, -6), to: today };
    case "week": {
      const offset = (fromIso(today).getDay() + 6) % 7;
      const from = addDays(today, -offset);
      return { from, to: addDays(from, 6) };
    }
    case "month":
      return monthRange(today.slice(0, 7));
    case "next30":
      return { from: today, to: addDays(today, 30) };
    case "last30":
      return { from: addDays(today, -30), to: today };
    case "year": {
      const year = today.slice(0, 4);
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    }
    case "any":
      return null;
    case "custom":
      return custom;
  }
};

export const formatDay = (iso: string, _withYear = true) => formatDmy(iso);

export const formatWeekday = (iso: string, _withYear = false) => formatDmy(iso);

export const formatDateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : formatDateTime12(date);
};

export const formatRange = (start: string, end: string) => {
  if (start === end) return formatDay(start);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${formatDay(start, !sameYear)} – ${formatDay(end)}`;
};

export const formatNumber = (value: string | number) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0$/, "");
};

export const formatDays = (value: string | number) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return `${formatNumber(n)} ${n === 1 ? "day" : "days"}`;
};

export const halfLabel = (value: string | null) =>
  value === "am" ? "first half" : value === "pm" ? "second half" : null;

export const halfNote = (
  row: Pick<LeaveRequest, "startDate" | "endDate" | "startHalfDay" | "endHalfDay">,
) => {
  const start = halfLabel(row.startHalfDay);
  const end = halfLabel(row.endHalfDay);
  if (row.startDate === row.endDate) {
    if (start && end && start !== end) return null;
    const half = start ?? end;
    return half ? `Half day, ${half}` : null;
  }
  const parts = [start ? `starts ${start}` : null, end ? `ends ${end}` : null].filter(Boolean);
  return parts.length ? parts.join(", ").replace(/^./, (c) => c.toUpperCase()) : null;
};

export const LEAVE_TRACKER_STATUSES = ["approved", "pending", "rejected"] as const;
export type LeaveTrackerStatus = (typeof LEAVE_TRACKER_STATUSES)[number];

/** Leave Tracker only displays approved, pending, and rejected requests (excluding cancelled rows). */
export const isLeaveTrackerVisibleStatus = (status: string): status is LeaveTrackerStatus =>
  status === "approved" || status === "pending" || status === "rejected";

export const statusLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1);

export const statusClass = (status: string) =>
  status === "cancelled" ? "is-muted" : `is-${status}`;

/** Returns `"review"` only for pending team requests an approver can act on, else `"view"`. */
export const leaveTrackerRowAction = (input: {
  canApprove: boolean;
  status: string;
}): "review" | "view" => (input.canApprove && input.status === "pending" ? "review" : "view");

export const canShowLeaveDecisionActions = (input: {
  mode: "view" | "review";
  canApprove: boolean;
  status: string;
}) => input.mode === "review" && input.canApprove && input.status === "pending";

/** Filters active leave types by an employee's loaded leave balances (`null` = not yet loaded). */
export const filterLeaveTypesByBalances = <T extends { id: string }>(
  leaveTypes: readonly T[],
  balances: ReadonlyArray<{ leaveTypeId: string }> | null,
): T[] => {
  if (!balances) return [...leaveTypes];
  const allowed = new Set(balances.map((row) => row.leaveTypeId));
  return leaveTypes.filter((row) => allowed.has(row.id));
};

/** Record leave stays available in Leave Request modals across review, approved, and rejected views. */
export const canRecordLeaveInRequestModal = (
  canRecord: boolean,
  status: string | null | undefined,
): boolean => Boolean(canRecord && status !== "cancelled");

/** The approved leave the caller may cancel on this date; the opened request wins a shared date. */
export const leaveToCancelOn = (
  requests: readonly LeaveRequest[],
  day: string | null,
  openedId: string,
): LeaveRequest | null => {
  if (!day) return null;
  const onDay = requests.filter(
    (row) => row.canCancel && row.startDate <= day && row.endDate >= day,
  );
  return onDay.find((row) => row.id === openedId) ?? onDay[0] ?? null;
};

export const personName = (row: LeaveRequest) => row.membership?.name || "Employee";

export const personSub = (row: LeaveRequest) =>
  [
    row.membership?.designationName,
    row.membership?.employeeNumber ? `#${row.membership.employeeNumber}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

export const isOngoing = (row: LeaveRequest, today: string) =>
  row.status === "approved" && row.startDate <= today && row.endDate >= today;

/** Spreadsheets run cells starting with = + - @ (or a tab/CR) as formulas, so those are prefixed with '. */
export const csvCell = (value: string | number | null | undefined) => {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};
