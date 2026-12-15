import type { AttendanceRecord } from "./types";

export type AttendanceStatusKey = "present" | "half_day" | "on_leave" | "not_checked_in";
export type AttendanceStatusCounts = Record<AttendanceStatusKey, number>;

export const attendanceHistoryQueryContextKey = (
  teamContextKey: string,
  selectedDateVersion: number,
  refreshSignal: number,
  params: URLSearchParams,
) => {
  const normalized = new URLSearchParams(params);
  normalized.delete("page");
  return `${teamContextKey}|${selectedDateVersion}|${refreshSignal}|${normalized}`;
};

export const attendanceSummaryPage = (contextChanged: boolean, currentPage: number) =>
  contextChanged ? 1 : currentPage;

export const attendanceStatusCounts = (rows: AttendanceRecord[]): AttendanceStatusCounts => {
  const counts: AttendanceStatusCounts = {
    present: 0,
    half_day: 0,
    on_leave: 0,
    not_checked_in: 0,
  };
  for (const row of rows) {
    if (row.status === "present") counts.present += 1;
    if (row.status === "half_day") counts.half_day += 1;
    if (row.status === "on_leave") counts.on_leave += 1;
    if (!row.checkIn && row.status !== "on_leave") counts.not_checked_in += 1;
  }
  return counts;
};

export const attendanceCardValue = (
  selected: boolean,
  key: AttendanceStatusKey,
  summary: AttendanceStatusCounts | null,
  filteredTotal: { queryKey: string; total: number } | null,
  queryKey: string,
) =>
  selected
    ? filteredTotal?.queryKey === queryKey
      ? filteredTotal.total
      : null
    : (summary?.[key] ?? null);
