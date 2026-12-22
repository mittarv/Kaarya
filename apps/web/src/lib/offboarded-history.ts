import type { ExitCase, LeaveRequest } from "./types";

const ymd = (value: string | null | undefined) =>
  value && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;

/** "3y 8m" between joining and last working day; null when either date is missing. */
export const tenureLabel = (joinedOn?: string | null, lastWorkingDay?: string | null) => {
  const from = ymd(joinedOn);
  const to = ymd(lastWorkingDay);
  if (!from || !to || to < from) return null;
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  let months = (ty - fy) * 12 + (tm - fm) - (td < fd ? 1 : 0);
  if (months < 0) months = 0;
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (!years) return `${rest}m`;
  return rest ? `${years}y ${rest}m` : `${years}y`;
};

/** Days of approved leave, summed from each request's server-computed day count. */
export const approvedLeaveDays = (requests: readonly Pick<LeaveRequest, "status" | "dayCount">[]) =>
  requests
    .filter((row) => row.status === "approved")
    .reduce((sum, row) => sum + (Number(row.dayCount) || 0), 0);

/** Months from the last working day back to joining, newest first, as YYYY-MM. */
export const historyMonths = (joinedOn?: string | null, lastWorkingDay?: string | null) => {
  const to = ymd(lastWorkingDay);
  if (!to) return [];
  const from = ymd(joinedOn) ?? to;
  const out: string[] = [];
  let [y, m] = to.split("-").map(Number);
  const [fy, fm] = from.split("-").map(Number);
  while ((y > fy || (y === fy && m >= fm)) && out.length < 600) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
};

/** First and last calendar day of a YYYY-MM month. */
export const monthRange = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
};

/** The exit case that ended employment: the latest closed one, else the latest of any. */
export const latestExitCase = <T extends Pick<ExitCase, "status" | "closedAt" | "createdAt">>(
  cases: readonly T[],
) => {
  const time = (row: T) => row.closedAt ?? row.createdAt;
  const sorted = [...cases].sort((a, b) => time(b).localeCompare(time(a)));
  return sorted.find((row) => row.status === "closed") ?? sorted[0] ?? null;
};
