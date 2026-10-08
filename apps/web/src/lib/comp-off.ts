import type { CompOffCreditState, CompOffRequest, CompOffRequestStatus } from "./types";

export const compOffDurationLabel = (portion: CompOffRequest["dayPortion"]) =>
  portion === "half" ? "Half day" : "Full day";

export const formatCompOffDays = (value: string | number | null | undefined) => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return "0 days";
  const text = Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
  return `${text} ${n === 1 ? "day" : "days"}`;
};

export const COMP_OFF_STATUS_LABELS: Record<CompOffRequestStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Withdrawn",
};

export const COMP_OFF_STATE_LABELS: Record<CompOffCreditState, string> = {
  active: "Active",
  used: "Used",
  expired: "Expired",
};

export const workedTimeLabel = (minutes: number) => {
  if (!minutes || minutes <= 0) return "No hours logged";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest}m worked`;
  return rest ? `${hours}h ${rest}m worked` : `${hours}h worked`;
};

const shiftIso = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * Days an employee can still claim: nothing in the future, and nothing so old that
 * the comp off would already have expired.
 */
export const claimableWindow = (today: string, validityDays: number) => ({
  min: shiftIso(today, -Math.max(0, validityDays)),
  max: today,
});

export type CompOffFilters = {
  query: string;
  status: "" | CompOffRequestStatus;
  state: "" | CompOffCreditState;
};

export const filterCompOffRequests = (rows: CompOffRequest[], filters: CompOffFilters) => {
  const query = filters.query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filters.status && row.status !== filters.status) return false;
    if (filters.state && row.credit?.state !== filters.state) return false;
    if (!query) return true;
    return [
      row.membership?.name,
      row.membership?.employeeNumber,
      row.membership?.departmentName,
      row.reason,
    ].some((value) => value?.toLowerCase().includes(query));
  });
};
