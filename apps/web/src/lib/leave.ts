import type { LeaveBalance, LeaveRequest, LeaveType } from "./types";
import { formatDmy } from "./dates";

/** Today as YYYY-MM-DD in the viewer's timezone, matching what `<input type="date">` shows. */
export const localTodayIso = (now: Date = new Date()) => now.toLocaleDateString("en-CA");

/** Employees may withdraw their own leave only before its start date, unless auto-approval is on. */
export const canWithdrawOwnLeave = (
  row: Pick<LeaveRequest, "status" | "startDate" | "fromEntity">,
  today: string = localTodayIso(),
  autoApproval = false,
) =>
  !autoApproval &&
  !row.fromEntity &&
  (row.status === "pending" || row.status === "approved") &&
  row.startDate.slice(0, 10) > today;

const formatAmount = (value: number) =>
  Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");

/** "2 added" / "1.5 removed" for HR balance adjustments, or null when nothing changed. */
export const adjustmentLabel = (row: Pick<LeaveBalance, "adjusted">): string | null => {
  const value = Number.parseFloat(row.adjusted ?? "0");
  if (!Number.isFinite(value) || value === 0) return null;
  return value > 0 ? `${formatAmount(value)} added` : `${formatAmount(-value)} removed`;
};

const formatDay = (iso: string) => formatDmy(iso);

/** Mirrors the API: no 0, and no deduction past the available balance unless the type allows it. */
export const adjustAmountIssue = (
  amount: string,
  leaveType: Pick<LeaveType, "negativeBalanceAllowed"> | undefined,
  balance: Pick<LeaveBalance, "available" | "balance"> | undefined,
) => {
  const value = Number(amount.trim());
  if (!amount.trim() || !Number.isFinite(value)) return null;
  if (value === 0) return "Enter an amount other than 0.";
  if (value > 0 || !leaveType || leaveType.negativeBalanceAllowed || !balance) return null;
  const available = Number(balance.available ?? balance.balance);
  if (Math.round((available + value) * 100) >= 0) return null;
  return `You can remove at most ${Number(Math.max(0, available).toFixed(2))} days (available balance).`;
};

const formatLongDay = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** "Leave year 10 Aug 2026 – 9 Aug 2027 · renews 10 Aug 2027", or the same for an N-day cycle. */
export const leaveYearLabel = (
  balances: Array<Pick<LeaveBalance, "compOff" | "cycleStart" | "cycleEnd" | "resetIntervalDays">>,
) => {
  const row = balances.find((b) => !b.compOff && b.cycleStart && b.cycleEnd);
  if (!row?.cycleStart || !row.cycleEnd) return null;
  const renews = new Date(Date.parse(`${row.cycleEnd}T00:00:00Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  const kind =
    row.resetIntervalDays !== undefined &&
    row.resetIntervalDays !== null &&
    row.resetIntervalDays > 0
      ? "Leave cycle"
      : "Leave year";
  return `${kind} ${formatLongDay(row.cycleStart)} – ${formatLongDay(row.cycleEnd)} · renews ${formatLongDay(renews)}`;
};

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

/** Only assigned balances may be selected for a new leave request. */
export const buildLeaveTypeOptions = (
  leaveTypes: Array<Pick<LeaveType, "id" | "name">>,
  balances: Array<Pick<LeaveBalance, "leaveTypeId" | "leaveTypeName" | "status">>,
) => {
  const list = balances
    .filter((balance) => balance.status === "active")
    .map((balance) => ({
      value: balance.leaveTypeId,
      label:
        leaveTypes.find((type) => type.id === balance.leaveTypeId)?.name ?? balance.leaveTypeName,
    }));
  return [{ value: "", label: "Select Leave Type" }, ...list];
};

/** Resolves selected leave type, falling back to balance data if not in leaveTypes. */
export const resolveSelectedLeaveType = (
  leaveTypeId: string,
  leaveTypes: LeaveType[],
  fallbackBal?: LeaveBalance | null,
): LeaveType | undefined => {
  if (!leaveTypeId) return undefined;
  const found = leaveTypes.find((t) => t.id === leaveTypeId);
  if (found) return found;
  if (!fallbackBal || fallbackBal.leaveTypeId !== leaveTypeId) return undefined;
  return {
    id: leaveTypeId,
    name: fallbackBal.leaveTypeName,
    code: fallbackBal.leaveTypeCode,
    description: null,
    paid: fallbackBal.paid ?? true,
    annualAllowance: fallbackBal.annualAllowance ?? 0,
    minNoticeDays: fallbackBal.minNoticeDays ?? 0,
    carryForward: false,
    maxCarryForward: null,
    negativeBalanceAllowed: false,
    halfDayAllowed: true,
    status: "active",
  };
};
