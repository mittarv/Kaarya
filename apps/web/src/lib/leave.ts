import type { LeaveBalance, LeaveRequest } from "./types";

/** Today as YYYY-MM-DD in the viewer's timezone, matching what `<input type="date">` shows. */
export const localTodayIso = (now: Date = new Date()) => now.toLocaleDateString("en-CA");

/** Employees may only withdraw their own leave before its first day. */
export const canWithdrawOwnLeave = (
  row: Pick<LeaveRequest, "status" | "startDate">,
  today: string = localTodayIso(),
) => (row.status === "pending" || row.status === "approved") && row.startDate > today;

const formatAmount = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");

/** "2 added" / "1.5 removed" for HR balance adjustments, or null when nothing changed. */
export const adjustmentLabel = (row: Pick<LeaveBalance, "adjusted">): string | null => {
  const value = Number.parseFloat(row.adjusted ?? "0");
  if (!Number.isFinite(value) || value === 0) return null;
  return value > 0 ? `${formatAmount(value)} added` : `${formatAmount(-value)} removed`;
};

const formatDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });

const formatDayRange = (startDate: string, endDate: string) =>
  startDate === endDate ? formatDay(startDate) : `${formatDay(startDate)} – ${formatDay(endDate)}`;

/** Confirmation copy that matches what is being withdrawn — a request or an approved leave. */
export const withdrawDialogCopy = (
  row: Pick<LeaveRequest, "status" | "startDate" | "endDate" | "dayCount"> & {
    leaveType?: { name: string } | null;
  },
) => {
  const typeName = row.leaveType?.name ?? "leave";
  const dates = formatDayRange(row.startDate, row.endDate);
  const days = Number.parseFloat(row.dayCount || "0");
  const dayText = `${formatAmount(days)} day${days === 1 ? "" : "s"}`;
  if (row.status === "approved") {
    return {
      title: "Withdraw approved leave?",
      description: `Your approved ${typeName} for ${dates} will be cancelled and ${dayText} returned to your balance.`,
      confirmLabel: "Withdraw leave",
      success: "Leave withdrawn. Balance restored.",
    };
  }
  return {
    title: "Withdraw leave request?",
    description: `Your pending ${typeName} request for ${dates} will be cancelled before it is reviewed. You can submit a new one later if needed.`,
    confirmLabel: "Withdraw request",
    success: "Leave request withdrawn.",
  };
};
