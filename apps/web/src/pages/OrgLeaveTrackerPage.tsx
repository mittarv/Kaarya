import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CalendarClock,
  CalendarDays,
  Download,
  Hourglass,
  ArrowUpDown,
  SlidersHorizontal,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { activeMembership, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import Select from "../ui/Select";
import {
  LEAVE_TYPE_COLORS,
  addDays,
  canRecordLeaveInRequestModal,
  csvCell,
  formatDay,
  formatDays,
  formatRange,
  halfNote,
  isLeaveTrackerVisibleStatus,
  leaveTrackerRowAction,
  monthRange,
  periodRange,
  personName,
  personSub,
  statusClass,
  statusLabel,
  toIso,
  type DateRange,
  type LeaveTrackerStatus,
  type Period,
} from "../lib/leave-tracker";
import type { LeaveRequest } from "../lib/types";
import { useClientTablePage } from "../lib/useClientTablePage";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import CsvExportDialog from "../ui/CsvExportDialog";
import FormModal from "../ui/FormModal";
import LeaveRequestModal, { LeaveDecisionDialog } from "../ui/LeaveRequestModal";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import RowActions from "../ui/RowActions";
import TablePagination from "../ui/TablePagination";
import SearchField from "../ui/SearchField";

const LIST_LIMIT = 1000;

type StatusFilter = "all" | LeaveTrackerStatus;
type Tile = "today" | "soon" | "pending" | "month";
type LeaveSortColumn =
  "employee" | "department" | "leaveType" | "dates" | "days" | "status" | "applied";

const LEAVE_PERIODS: Array<{
  id: Extract<Period, "any" | "today" | "last7" | "month">;
  label: string;
}> = [
  { id: "any", label: "All" },
  { id: "today", label: "Today" },
  { id: "last7", label: "Last 7 days" },
  { id: "month", label: "This month" },
];

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "approved", label: "Approved" },
  { value: "pending", label: "Pending" },
  { value: "rejected", label: "Rejected" },
];

const TILE_LABELS: Record<Tile, string> = {
  today: "On leave today",
  soon: "On leave in next 7 days",
  pending: "Waiting for approval",
  month: "On leave this month",
};

const appliedOn = (row: LeaveRequest) => toIso(new Date(row.createdAt));

function Person({ row, compact = false }: { row: LeaveRequest; compact?: boolean }) {
  const sub = personSub(row);
  return (
    <span className="lt-person">
      <PersonAvatar
        firstName={row.membership?.firstName ?? personName(row)}
        lastName={row.membership?.lastName ?? undefined}
        avatarUrl={row.membership?.avatarUrl}
        size="sm"
      />
      <span className="lt-person-copy">
        <strong>{personName(row)}</strong>
        {!compact && sub ? <span>{sub}</span> : null}
      </span>
    </span>
  );
}

function StatTile({
  icon,
  tone,
  value,
  label,
  active,
  onClick,
}: {
  icon: ReactNode;
  tone: string;
  value: number;
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`la-stat lt-stat is-${tone}${active ? " is-selected" : ""}`}
      aria-pressed={active}
      onClick={onClick}
    >
      <span className="la-stat-icon" aria-hidden>
        {icon}
      </span>
      <span>
        <strong>{value}</strong>
        <span>{label}</span>
      </span>
    </button>
  );
}

export default function OrgLeaveTrackerPage({
  canApprove,
  canEdit = false,
  canCancel = false,
  canExport,
  canRecord = false,
  onAdjustBalance,
}: {
  canApprove: boolean;
  canEdit?: boolean;
  canCancel?: boolean;
  canExport: boolean;
  canRecord?: boolean;
  onAdjustBalance?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const currentMembershipId = activeMembership(readUser())?.membershipId ?? null;
  const [csvOpen, setCsvOpen] = useState(false);
  const today = useMemo(() => toIso(new Date()), []);
  const thisMonth = today.slice(0, 7);
  const defaultCustom = useMemo(() => ({ from: today, to: addDays(today, 30) }), [today]);

  const [period, setPeriod] = useState<Period>("any");
  const [custom, setCustom] = useState<DateRange>(defaultCustom);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [query, setQuery] = useState("");
  const [tile, setTile] = useState<Tile | null>(null);
  const [sortColumn, setSortColumn] = useState<LeaveSortColumn>("applied");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const tableViewportRef = useRef<HTMLDivElement>(null);
  const responsivePageSize = useResponsivePageSize({ containerRef: tableViewportRef });
  const [reloadKey, setReloadKey] = useState(0);
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [loadingRows, setLoadingRows] = useState(true);
  const [autoApproval, setAutoApproval] = useState(false);
  const [summary, setSummary] = useState<{
    approved: LeaveRequest[];
    pending: LeaveRequest[];
  } | null>(null);
  const [selected, setSelected] = useState<{
    row: LeaveRequest;
    mode: "view" | "review";
  } | null>(null);
  const [approving, setApproving] = useState<LeaveRequest | null>(null);
  const [approvingBusy, setApprovingBusy] = useState(false);
  const [cancellingRow, setCancellingRow] = useState<LeaveRequest | null>(null);
  const [cancellingBusy, setCancellingBusy] = useState(false);
  const [editingRow, setEditingRow] = useState<LeaveRequest | null>(null);
  const [typeNames, setTypeNames] = useState<ReadonlyMap<string, string>>(() => new Map());

  /** The list is fetched by leave type, so remember every type seen to keep the filter options stable. */
  const rememberTypes = useCallback((list: LeaveRequest[]) => {
    setTypeNames((current) => {
      if (list.every((row) => current.has(row.leaveTypeId))) return current;
      const next = new Map(current);
      for (const row of list) {
        if (!next.has(row.leaveTypeId)) next.set(row.leaveTypeId, row.leaveType?.name ?? "Leave");
      }
      return next;
    });
  }, []);

  const closeDrawer = useCallback(() => setSelected(null), []);
  const openRow = useCallback((row: LeaveRequest) => setSelected({ row, mode: "view" }), []);
  const reviewRow = useCallback((row: LeaveRequest) => setSelected({ row, mode: "review" }), []);
  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

  const range = periodRange(period, today, custom);
  const shownRange: DateRange = period === "custom" ? custom : (range ?? { from: "", to: "" });
  const applyShownRange = (next: DateRange) => {
    setTile(null);
    const matched = LEAVE_PERIODS.find((item) => {
      const preset = periodRange(item.id, today, next);
      return preset?.from === next.from && preset?.to === next.to;
    });
    if (matched && next.from && next.to && next.from <= next.to) {
      setPeriod(matched.id);
      return;
    }
    setCustom(next);
    setPeriod("custom");
  };
  const rangeValid = !range || Boolean(range.from && range.to && range.from <= range.to);
  const rangeFrom = range?.from ?? "";
  const rangeTo = range?.to ?? "";

  useEffect(() => {
    const current = monthRange(thisMonth);
    const soon = addDays(today, 7);
    const to = current.to > soon ? current.to : soon;
    let cancelled = false;
    void Promise.all([
      api<{ success: true; data: LeaveRequest[] }>(
        `/api/org/leave/requests?status=approved&from=${current.from}&to=${to}&limit=${LIST_LIMIT}`,
      ),
      api<{ success: true; data: LeaveRequest[] }>(
        `/api/org/leave/requests?status=pending&limit=${LIST_LIMIT}`,
      ),
      api<{ success: true; data: { autoApproval: boolean } }>("/api/org/leave/settings").catch(
        () => ({ success: true as const, data: { autoApproval: false } }),
      ),
    ])
      .then(([approved, pending, settings]) => {
        if (cancelled) return;
        setSummary({ approved: approved.data, pending: pending.data });
        setAutoApproval(Boolean(settings.data?.autoApproval));
        rememberTypes([...approved.data, ...pending.data]);
      })
      .catch((err) => {
        if (!cancelled) showError(err instanceof Error ? err.message : "Could not load leave.");
      });
    return () => {
      cancelled = true;
    };
  }, [today, thisMonth, reloadKey, showError, rememberTypes]);

  useEffect(() => {
    if (!rangeValid) return;
    let cancelled = false;
    setLoadingRows(true);
    const params = new URLSearchParams({ limit: String(LIST_LIMIT) });
    if (rangeFrom) params.set("from", rangeFrom);
    if (rangeTo) params.set("to", rangeTo);
    if (status !== "all") params.set("status", status);
    if (leaveTypeId) params.set("leaveTypeId", leaveTypeId);
    void api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests?${params}`)
      .then((body) => {
        if (cancelled) return;
        const visibleRows = body.data.filter((row) => isLeaveTrackerVisibleStatus(row.status));
        setRows(visibleRows);
        rememberTypes(visibleRows);
      })
      .catch((err) => {
        if (!cancelled) showError(err instanceof Error ? err.message : "Could not load leave.");
      })
      .finally(() => {
        if (!cancelled) setLoadingRows(false);
      });
    return () => {
      cancelled = true;
    };
  }, [rangeFrom, rangeTo, rangeValid, status, leaveTypeId, reloadKey, showError, rememberTypes]);

  const stats = useMemo(() => {
    if (!summary) return null;
    const current = monthRange(thisMonth);
    const soon = addDays(today, 7);
    const approved = summary.approved;
    return {
      today: approved
        .filter((r) => r.startDate <= today && r.endDate >= today)
        .toSorted((a, b) => personName(a).localeCompare(personName(b))),
      soon: approved.filter((r) => r.startDate > today && r.startDate <= soon),
      pending: summary.pending,
      awayThisMonth: new Set(
        approved
          .filter((r) => r.startDate <= current.to && r.endDate >= current.from)
          .map((r) => r.membershipId),
      ).size,
    };
  }, [summary, today, thisMonth]);

  const typeOrder = useMemo(
    () => [...typeNames.entries()].toSorted((a, b) => a[1].localeCompare(b[1])),
    [typeNames],
  );

  const colorFor = useMemo(() => {
    const index = new Map(typeOrder.map(([id], i) => [id, i]));
    return (id: string) =>
      LEAVE_TYPE_COLORS[(index.get(id) ?? typeOrder.length) % LEAVE_TYPE_COLORS.length]!;
  }, [typeOrder]);

  const departments = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows ?? []) {
      const id = row.membership?.departmentId;
      if (id && !map.has(id)) map.set(id, row.membership?.departmentName ?? "Department");
    }
    return [...map.entries()].toSorted((a, b) => a[1].localeCompare(b[1]));
  }, [rows]);

  const baseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      if (!isLeaveTrackerVisibleStatus(row.status)) return false;
      if (leaveTypeId && row.leaveTypeId !== leaveTypeId) return false;
      if (departmentId && row.membership?.departmentId !== departmentId) return false;
      if (!q) return true;
      return [
        row.membership?.name,
        row.membership?.employeeNumber,
        row.membership?.departmentName,
        row.membership?.designationName,
        row.leaveType?.name,
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(q));
    });
  }, [rows, leaveTypeId, departmentId, query]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const row of baseFiltered) counts[row.status] = (counts[row.status] ?? 0) + 1;
    return counts;
  }, [baseFiltered]);

  const toggleSort = (column: LeaveSortColumn) => {
    if (sortColumn === column) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortColumn(column);
      setSortDir(column === "applied" || column === "dates" ? "desc" : "asc");
    }
  };

  const filtered = useMemo(() => {
    const list = baseFiltered.filter((row) => status === "all" || row.status === status);
    const value = (row: LeaveRequest, column: LeaveSortColumn) => {
      switch (column) {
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
    return list.toSorted((a, b) => {
      const left = value(a, sortColumn);
      const right = value(b, sortColumn);
      const cmp =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right));
      if (cmp !== 0) return sortDir === "asc" ? cmp : -cmp;
      return (
        (b.createdAt ?? "").localeCompare(a.createdAt ?? "") ||
        personName(a).localeCompare(personName(b))
      );
    });
  }, [baseFiltered, status, sortColumn, sortDir]);

  const paginationResetKey = `${rangeFrom}|${rangeTo}|${status}|${leaveTypeId}|${departmentId}|${query}|${sortColumn}|${sortDir}`;
  const {
    page: currentPage,
    setPage,
    pageSize,
    totalPages: pageCount,
    rows: pageRows,
  } = useClientTablePage(filtered, paginationResetKey, responsivePageSize);
  const hasFilters = Boolean(
    tile || period !== "any" || status !== "all" || leaveTypeId || departmentId || query.trim(),
  );

  const clearFilters = () => {
    setTile(null);
    setPeriod("any");
    setCustom(defaultCustom);
    setStatus("all");
    setLeaveTypeId("");
    setDepartmentId("");
    setQuery("");
  };

  const toggleTile = (next: Tile) => {
    if (tile === next) clearFilters();
    else applyTile(next);
  };

  const applyTile = (next: Tile) => {
    clearFilters();
    setTile(next);
    if (next === "today") {
      setPeriod("today");
      setStatus("approved");
    } else if (next === "soon") {
      setPeriod("custom");
      setCustom({ from: addDays(today, 1), to: addDays(today, 7) });
      setStatus("approved");
    } else if (next === "pending") {
      setPeriod("any");
      setStatus("pending");
    } else {
      setPeriod("month");
      setStatus("approved");
    }
  };

  const confirmCancel = async () => {
    if (!cancellingRow || cancellingBusy) return;
    setCancellingBusy(true);
    try {
      await api(`/api/org/leave/requests/${cancellingRow.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ cancelReason: "Cancelled by manager/admin" }),
      });
      showSuccess("Leave request cancelled.");
      setCancellingRow(null);
      refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel leave.");
    } finally {
      setCancellingBusy(false);
    }
  };

  const confirmApprove = async () => {
    if (!approving) return;
    setApprovingBusy(true);
    try {
      await api(`/api/org/leave/requests/${approving.id}/approve`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Leave approved.");
      setApproving(null);
      setSelected(null);
      refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not approve this request.");
    } finally {
      setApprovingBusy(false);
    }
  };

  const exportCsv = (fileName: string) => {
    const head = [
      "Employee",
      "Employee ID",
      "Department",
      "Job title",
      "Leave type",
      "From",
      "To",
      "Half days",
      "Days",
      "Status",
      "Applied on",
      "Decided by",
      "Reason",
    ];
    const lines = filtered.map((row) =>
      [
        personName(row),
        row.membership?.employeeNumber,
        row.membership?.departmentName,
        row.membership?.designationName,
        row.leaveType?.name,
        row.startDate,
        row.endDate,
        halfNote(row),
        row.dayCount,
        row.status,
        appliedOn(row),
        row.approvedByName ?? row.cancelledByName,
        row.reason,
      ]
        .map(csvCell)
        .join(","),
    );
    const blob = new Blob([[head.join(","), ...lines].join("\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    setCsvOpen(false);
  };

  return (
    <div className="lt-page">
      <div className="la-stat-grid lt-stat-grid">
        <StatTile
          icon={<UserRound size={18} />}
          tone="blue"
          value={stats?.today.length ?? 0}
          label={TILE_LABELS.today}
          active={tile === "today"}
          onClick={() => toggleTile("today")}
        />
        <StatTile
          icon={<CalendarClock size={18} />}
          tone="teal"
          value={stats?.soon.length ?? 0}
          label={TILE_LABELS.soon}
          active={tile === "soon"}
          onClick={() => toggleTile("soon")}
        />
        <StatTile
          icon={<Hourglass size={18} />}
          tone="amber"
          value={stats?.pending.length ?? 0}
          label={TILE_LABELS.pending}
          active={tile === "pending"}
          onClick={() => toggleTile("pending")}
        />
        <StatTile
          icon={<Users size={18} />}
          tone="violet"
          value={stats?.awayThisMonth ?? 0}
          label={TILE_LABELS.month}
          active={tile === "month"}
          onClick={() => toggleTile("month")}
        />
      </div>

      <section className="la-panel">
        <div className="la-panel-toolbar">
          <h2>
            Leave requests
            {autoApproval ? (
              <span
                className="policies-badge is-paid"
                style={{ marginLeft: "0.5rem", fontSize: "0.75rem", verticalAlign: "middle" }}
                title="Leave requests are automatically approved upon submission"
              >
                Auto-approval (On)
              </span>
            ) : null}
          </h2>
          <div className="lt-toolbar-actions att-history-actions">
            <div className="att-period" role="group" aria-label="Leave period">
              {LEAVE_PERIODS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`att-period-btn${period === item.id ? " is-active" : ""}`}
                  aria-pressed={period === item.id}
                  onClick={() => {
                    setTile(null);
                    setPeriod(item.id);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            {canExport ? (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setCsvOpen(true)}
                disabled={!filtered.length}
              >
                <Download size={15} aria-hidden /> Export CSV
              </Button>
            ) : null}
            {onAdjustBalance ? (
              <Button type="button" onClick={onAdjustBalance}>
                <SlidersHorizontal size={15} aria-hidden /> Adjust balance
              </Button>
            ) : null}
          </div>
        </div>

        <div className="la-filterbar tracker-filter-toolbar">
          <SearchField
            containerClassName="la-search"

            value={query}
            placeholder="Search name, ID, department…"
            onChange={(event) => setQuery(event.target.value)}

            aria-label="Search employees"
          />
          <label className="la-field att-range-field">
            <span>From</span>
            <input
              type="date"
              aria-label="From"
              value={shownRange.from}
              max={shownRange.to || undefined}
              onChange={(event) => applyShownRange({ from: event.target.value, to: shownRange.to })}
            />
          </label>
          <label className="la-field att-range-field">
            <span>To</span>
            <input
              type="date"
              aria-label="To"
              value={shownRange.to}
              min={shownRange.from || undefined}
              onChange={(event) =>
                applyShownRange({ from: shownRange.from, to: event.target.value })
              }
            />
          </label>
          <div className="tracker-select-field">
            <Select
              compact
              aria-label="Status"
              value={status}
              onChange={(value) => {
                setTile(null);
                setStatus(value as StatusFilter);
              }}
              options={STATUS_OPTIONS.map((option) => ({
                value: option.value,
                label:
                  option.value === "all" || (status !== "all" && option.value !== status)
                    ? option.label
                    : `${option.label} (${statusCounts[option.value] ?? 0})`,
              }))}
            />
          </div>
          <div className="tracker-select-field">
            <Select
              compact
              aria-label="Leave type"
              value={leaveTypeId}
              placeholder="All leave types"
              onChange={setLeaveTypeId}
              options={[
                { value: "", label: "All leave types" },
                ...typeOrder.map(([id, name]) => ({ value: id, label: name })),
              ]}
            />
          </div>
          <div className="tracker-select-field">
            <Select
              compact
              aria-label="Department"
              value={departmentId}
              placeholder="All departments"
              onChange={setDepartmentId}
              options={[
                { value: "", label: "All departments" },
                ...departments.map(([id, name]) => ({ value: id, label: name })),
              ]}
            />
          </div>
          {hasFilters ? (
            <div className="lt-filter-note">
              {tile ? (
                <span className="muted">
                  Showing <strong>{TILE_LABELS[tile].toLowerCase()}</strong>
                </span>
              ) : null}
              <button type="button" className="lt-clear" onClick={clearFilters}>
                <X size={13} aria-hidden /> Clear filters
              </button>
            </div>
          ) : null}
        </div>

        <div ref={tableViewportRef}>
          {!rangeValid ? (
            <p className="muted la-empty">Choose a start date on or before the end date.</p>
          ) : loadingRows && !rows ? (
            <LoadingMark label="Loading leave" />
          ) : filtered.length ? (
            <>
              <div className={`data-table-wrap${loadingRows ? " lt-refreshing" : ""}`}>
                <table className="data-table la-table lt-table">
                  <thead>
                    <tr>
                      {(
                        [
                          ["employee", "Employee"],
                          ["department", "Department"],
                          ["leaveType", "Leave type"],
                          ["dates", "Dates"],
                          ["days", "Days"],
                          ["status", "Status"],
                          ["applied", "Applied"],
                        ] as const
                      ).map(([column, label]) => (
                        <th
                          key={column}
                          className={`is-sortable${column === "days" ? " lt-num" : ""}`}
                          aria-sort={
                            sortColumn === column
                              ? sortDir === "asc"
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                          onClick={() => toggleSort(column)}
                        >
                          <span className="la-th-content">
                            {label}{" "}
                            <ArrowUpDown
                              size={12}
                              className={`la-sort-icon ${sortColumn === column ? "is-active" : ""}`}
                            />
                          </span>
                        </th>
                      ))}
                      <th className="lt-actions-col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((row) => {
                      const actionMode = leaveTrackerRowAction({
                        canApprove,
                        status: row.status,
                        membershipId: row.membershipId,
                        currentMembershipId,
                      });
                      const openAction = () =>
                        actionMode === "review" ? reviewRow(row) : openRow(row);
                      const canEditRow = canEdit && row.status === "pending";
                      const canCancelRow =
                        canCancel && (row.status === "pending" || row.status === "approved");
                      return (
                        <tr
                          key={row.id}
                          className="lt-row"
                          tabIndex={0}
                          onClick={openAction}
                          onKeyDown={(event) => {
                            if (event.target !== event.currentTarget) return;
                            if (event.key === "Enter" || event.key === " ") {
                              event.preventDefault();
                              openAction();
                            }
                          }}
                        >
                          <td>
                            <Person row={row} />
                          </td>
                          <td>
                            {row.membership?.departmentName || <span className="muted">—</span>}
                          </td>
                          <td>
                            <span className="lt-type">
                              <i style={{ background: colorFor(row.leaveTypeId) }} aria-hidden />
                              {row.leaveType?.name ?? "Leave"}
                            </span>
                          </td>
                          <td>
                            <span className="lt-dates">
                              <span>{formatRange(row.startDate, row.endDate)}</span>
                              {halfNote(row) ? <small>{halfNote(row)}</small> : null}
                            </span>
                          </td>
                          <td className="lt-num">{formatDays(row.dayCount)}</td>
                          <td>
                            <span className={`la-status ${statusClass(row.status)}`}>
                              {statusLabel(row.status)}
                            </span>
                          </td>
                          <td className="muted lt-nowrap">{formatDay(appliedOn(row))}</td>
                          <td className="lt-actions-col">
                            <span
                              className="lt-row-actions"
                              onClick={(event) => event.stopPropagation()}
                              onKeyDown={(event) => event.stopPropagation()}
                            >
                              <button
                                type="button"
                                className="text-btn lt-action-link"
                                aria-label={`${actionMode === "review" ? "Review" : "View"} leave for ${personName(row)}`}
                                onClick={openAction}
                              >
                                {actionMode === "review" ? "Review" : "view"}
                              </button>
                              {canEditRow || canCancelRow ? (
                                <RowActions
                                  subject={`leave for ${personName(row)}`}
                                  items={[
                                    ...(canEditRow
                                      ? ([
                                          { kind: "edit", onSelect: () => setEditingRow(row) },
                                        ] as const)
                                      : []),
                                    ...(canCancelRow
                                      ? ([
                                          {
                                            kind: "cancel",
                                            label: "Cancel leave",
                                            onSelect: () => setCancellingRow(row),
                                          },
                                        ] as const)
                                      : []),
                                  ]}
                                />
                              ) : null}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {filtered.length > 0 ? (
                <TablePagination
                  page={currentPage}
                  pageSize={pageSize}
                  totalItems={filtered.length}
                  totalPages={pageCount}
                  onPageChange={setPage}
                  itemLabel="requests"
                  detail={
                    rows && rows.length >= LIST_LIMIT
                      ? `only the first ${LIST_LIMIT} requests are loaded, narrow the period to see more`
                      : undefined
                  }
                />
              ) : null}
            </>
          ) : (
            <div className="lt-empty">
              <CalendarDays
                size={28}
                strokeWidth={1.6}
                aria-hidden
                className="muted"
                style={{ marginBottom: "0.4rem" }}
              />
              <p>
                {hasFilters
                  ? "No leave matches these filters."
                  : period === "any"
                    ? "No leave requests yet."
                    : "No leave requests in this period."}
              </p>
              {hasFilters ? (
                <button type="button" className="text-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              ) : null}
            </div>
          )}
        </div>
      </section>

      {selected ? (
        <LeaveRequestModal
          request={selected.row}
          mode={selected.mode}
          today={today}
          canApprove={canApprove}
          canEdit={canEdit}
          canCancel={canCancel}
          canRecord={canRecordLeaveInRequestModal(canRecord, selected.row.status)}
          confirmingApproval={approving?.id === selected.row.id}
          colorFor={colorFor}
          onApprove={() => setApproving(selected.row)}
          onEdit={(row) => setEditingRow(row)}
          onCancel={(row) => setCancellingRow(row)}
          onDecided={refresh}
          onClose={closeDrawer}
        />
      ) : null}

      <LeaveDecisionDialog
        open={Boolean(approving)}
        title="Approve this leave?"
        confirmLabel={approvingBusy ? "Approving…" : "Approve"}
        busy={approvingBusy}
        onClose={() => !approvingBusy && setApproving(null)}
        onConfirm={() => void confirmApprove()}
      >
        <p className="lt-approve-confirm-copy">
          {approving
            ? `This will confirm the leave request for ${formatRange(approving.startDate, approving.endDate)} (${formatDays(approving.dayCount)}).`
            : ""}
        </p>
      </LeaveDecisionDialog>
      <ConfirmDialog
        open={Boolean(cancellingRow)}
        title="Cancel this leave?"
        description={
          cancellingRow
            ? `${personName(cancellingRow)} · ${cancellingRow.leaveType?.name ?? "Leave"} · ${formatRange(cancellingRow.startDate, cancellingRow.endDate)} (${formatDays(cancellingRow.dayCount)})`
            : undefined
        }
        confirmLabel="Cancel leave"
        busy={cancellingBusy}
        onClose={() => !cancellingBusy && setCancellingRow(null)}
        onConfirm={() => void confirmCancel()}
      />
      {editingRow ? (
        <EditLeaveDialog
          request={editingRow}
          open={Boolean(editingRow)}
          onClose={() => setEditingRow(null)}
          onSaved={() => {
            setEditingRow(null);
            refresh();
          }}
        />
      ) : null}
      <CsvExportDialog
        open={csvOpen}
        defaultName={range ? `leave-${range.from}-to-${range.to}.csv` : "leave-all.csv"}
        onClose={() => setCsvOpen(false)}
        onDownload={exportCsv}
      />
    </div>
  );
}

function EditLeaveDialog({
  request,
  open,
  onClose,
  onSaved,
}: {
  request: LeaveRequest;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [startDate, setStartDate] = useState(() =>
    request.startDate ? request.startDate.slice(0, 10) : "",
  );
  const [endDate, setEndDate] = useState(() =>
    request.endDate ? request.endDate.slice(0, 10) : "",
  );
  const [reason, setReason] = useState(request.reason || "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setStartDate(request.startDate ? request.startDate.slice(0, 10) : "");
    setEndDate(request.endDate ? request.endDate.slice(0, 10) : "");
    setReason(request.reason || "");
  }, [request]);

  const handleSubmit = async () => {
    if (saving) return;
    if (endDate < startDate) {
      showError("End date cannot be before start date.");
      return;
    }
    setSaving(true);
    try {
      await api(`/api/org/leave/requests/${request.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          startDate,
          endDate,
          reason,
        }),
      });
      showSuccess("Leave request updated.");
      onSaved();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update leave request.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open={open}
      title="Edit leave request"
      description={`${personName(request)} · ${request.leaveType?.name ?? "Leave"}`}
      submitLabel="Save changes"
      busy={saving}
      onClose={onClose}
      onSubmit={handleSubmit}
    >
      <div className="form-grid edit-leave-form-grid">
        <label>
          <span>Start date</span>
          <input
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
          />
        </label>
        <label>
          <span>End date</span>
          <input
            type="date"
            required
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
        </label>
        <label className="form-full">
          <span>Reason / Remark</span>
          <textarea
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason for leave"
          />
        </label>
      </div>
    </FormModal>
  );
}
