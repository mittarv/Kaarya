import { isLeaveTrackerVisibleStatus, personName, statusLabel } from "./leave-tracker";
import type { LeaveRequest } from "./types";

export type LeaveExportSortColumn =
  "employee" | "department" | "leaveType" | "dates" | "days" | "status" | "applied";

export const leaveExportEligibleRows = (rows: readonly LeaveRequest[]) =>
  rows.filter((row) => row.clientExportable === true);

export const leaveExportActionAvailable = (
  eligibleRows: readonly LeaveRequest[],
  context: { canExport: boolean; loading: boolean; rangeValid: boolean },
) => context.canExport && !context.loading && context.rangeValid && eligibleRows.length > 0;

export const filterAndSortLeaveExportRows = (
  rows: readonly LeaveRequest[],
  filters: {
    query: string;
    departmentId: string;
    leaveTypeId: string;
    status: string;
    sortColumn: LeaveExportSortColumn;
    sortDir: "asc" | "desc";
  },
) => {
  const query = filters.query.trim().toLowerCase();
  const filtered = rows.filter((row) => {
    if (!isLeaveTrackerVisibleStatus(row.status)) return false;
    if (filters.status !== "all" && row.status !== filters.status) return false;
    if (filters.leaveTypeId && row.leaveTypeId !== filters.leaveTypeId) return false;
    if (filters.departmentId && row.membership?.departmentId !== filters.departmentId) return false;
    if (!query) return true;
    return [
      row.membership?.name,
      row.membership?.employeeNumber,
      row.membership?.departmentName,
      row.membership?.designationName,
      row.leaveType?.name,
    ]
      .filter(Boolean)
      .some((value) => String(value).toLowerCase().includes(query));
  });
  const value = (row: LeaveRequest) => {
    switch (filters.sortColumn) {
      case "employee":
        return personName(row).toLowerCase();
      case "department":
        return (row.membership?.departmentName ?? "").toLowerCase();
      case "leaveType":
        return (row.leaveType?.name ?? "").toLowerCase();
      case "dates":
        return row.startDate;
      case "days":
        return Number.parseFloat(row.dayCount || "0");
      case "status":
        return statusLabel(row.status).toLowerCase();
      case "applied":
        return row.createdAt;
    }
  };
  return filtered.toSorted((a, b) => {
    const left = value(a);
    const right = value(b);
    const cmp =
      typeof left === "number" && typeof right === "number"
        ? left - right
        : String(left).localeCompare(String(right));
    if (cmp !== 0) return filters.sortDir === "asc" ? cmp : -cmp;
    return (
      (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
      personName(a).localeCompare(personName(b))
    );
  });
};

export const leaveExportRowsMatch = (
  left: readonly LeaveRequest[],
  right: readonly LeaveRequest[],
) => left.length === right.length && left.every((row, index) => row.id === right[index]?.id);

export const leaveExportListParams = (args: {
  limit: number;
  membershipId?: string;
  from?: string;
  to?: string;
  status?: string;
  leaveTypeId?: string;
}) => {
  const params = new URLSearchParams({ limit: String(args.limit) });
  if (args.membershipId) params.set("membershipId", args.membershipId);
  if (args.from) params.set("from", args.from);
  if (args.to) params.set("to", args.to);
  if (args.status && args.status !== "all") params.set("status", args.status);
  if (args.leaveTypeId) params.set("leaveTypeId", args.leaveTypeId);
  return params;
};
