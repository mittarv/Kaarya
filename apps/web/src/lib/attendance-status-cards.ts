export type AttendanceStatusCounts = Record<
  "present" | "half_day" | "on_leave" | "not_checked_in",
  number
>;

export const attendanceSummaryQueryKey = (
  teamContextKey: string,
  selectedDateVersion: number,
  refreshSignal: number,
  filters: {
    membershipId?: string | null;
    from: string;
    to: string;
    departmentId: string;
    shiftTypeId: string;
    search: string;
  },
) =>
  JSON.stringify([
    teamContextKey,
    selectedDateVersion,
    refreshSignal,
    filters.membershipId ?? "",
    filters.from,
    filters.to,
    filters.departmentId,
    filters.shiftTypeId,
    filters.search,
  ]);
