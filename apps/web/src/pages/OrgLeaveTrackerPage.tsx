import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  CalendarClock,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Hourglass,
  ArrowUpDown,
  Ban,
  Pencil,
  Search,
  SlidersHorizontal,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  LEAVE_TYPE_COLORS,
  addDays,
  csvCell,
  formatDay,
  formatDays,
  formatRange,
  halfNote,
  monthRange,
  periodRange,
  personName,
  personSub,
  statusClass,
  statusLabel,
  toIso,
  type DateRange,
  type Period,
} from "../lib/leave-tracker";
import type { LeaveRequest } from "../lib/types";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import CsvExportDialog from "../ui/CsvExportDialog";
import ConfirmDialog from "../ui/ConfirmDialog";
import LeaveRequestModal from "../ui/LeaveRequestModal";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";

const LIST_LIMIT = 1000;

type StatusFilter = "all" | "approved" | "pending" | "rejected" | "cancelled";
type Tile = "today" | "soon" | "pending" | "month";
type LeaveSortColumn =
  "employee" | "department" | "leaveType" | "dates" | "days" | "status" | "applied";

const PERIOD_OPTIONS: Array<{ value: Period; label: string }> = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "next30", label: "Next 30 days" },
  { value: "last30", label: "Last 30 days" },
  { value: "year", label: "This year" },
  { value: "any", label: "Any time" },
  { value: "custom", label: "Custom range" },
];

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "approved", label: "Approved" },
  { value: "pending", label: "Pending" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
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
  const [csvOpen, setCsvOpen] = useState(false);
  const today = useMemo(() => toIso(new Date()), []);
  const thisMonth = today.slice(0, 7);
  const defaultCustom = useMemo(() => ({ from: today, to: addDays(today, 30) }), [today]);

  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState<DateRange>(defaultCustom);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [query, setQuery] = useState("");
  const [tile, setTile] = useState<Tile | null>(null);
  const [sortColumn, setSortColumn] = useState<LeaveSortColumn>("applied");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [loadingRows, setLoadingRows] = useState(true);
  const pageSize = useResponsivePageSize({
    containerRef: tableContainerRef,
    measureKey: [
      loadingRows,
      rows?.length,
      query,
      status,
      period,
      tile,
      leaveTypeId,
      departmentId,
    ].join(":"),
  });
  const [autoApproval, setAutoApproval] = useState(false);
  const [summary, setSummary] = useState<{
    approved: LeaveRequest[];
    pending: LeaveRequest[];
  } | null>(null);
  const [selected, setSelected] = useState<{ row: LeaveRequest; focusReject: boolean } | null>(
    null,
  );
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
  const openRow = useCallback((row: LeaveRequest) => setSelected({ row, focusReject: false }), []);
  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

  const range = periodRange(period, today, custom);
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
        setRows(body.data);
        rememberTypes(body.data);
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

  useEffect(() => {
    setPage(1);
  }, [rangeFrom, rangeTo, status, leaveTypeId, departmentId, query]);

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
    setPage(1);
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

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const hasFilters = Boolean(
    tile || period !== "month" || status !== "all" || leaveTypeId || departmentId || query.trim(),
  );

  const clearFilters = () => {
    setTile(null);
    setPeriod("month");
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
          <div className="lt-toolbar-actions">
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

        <div
          className={`la-filterbar${(rows && rows.length > 0) || hasFilters ? "" : " is-period-only"}`}
        >
          {(rows && rows.length > 0) || hasFilters ? (
            <label className="la-search">
              <Search size={14} aria-hidden />
              <span className="sr-only">Search employees</span>
              <input
                value={query}
                placeholder="Search name, ID, department…"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          ) : null}
          <div className="lt-filter-controls">
            <div className="lt-period-filter">
              <label className="la-select">
                <span className="sr-only">Period</span>
                <select
                  value={period}
                  onChange={(e) => {
                    setTile(null);
                    setPeriod(e.target.value as Period);
                  }}
                >
                  {PERIOD_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {period === "custom" ? (
                <div className="lt-custom-range">
                  <label>
                    <span className="sr-only">From</span>
                    <input
                      type="date"
                      value={custom.from}
                      max={custom.to || undefined}
                      onChange={(e) => {
                        setTile(null);
                        setCustom((c) => ({ ...c, from: e.target.value }));
                      }}
                    />
                  </label>
                  <span aria-hidden>–</span>
                  <label>
                    <span className="sr-only">To</span>
                    <input
                      type="date"
                      value={custom.to}
                      min={custom.from || undefined}
                      onChange={(e) => {
                        setTile(null);
                        setCustom((c) => ({ ...c, to: e.target.value }));
                      }}
                    />
                  </label>
                </div>
              ) : null}
            </div>
            {(rows && rows.length > 0) || hasFilters ? (
              <>
                <label className="la-select">
                  <span className="sr-only">Status</span>
                  <select
                    value={status}
                    onChange={(e) => {
                      setTile(null);
                      setStatus(e.target.value as StatusFilter);
                    }}
                  >
                    {STATUS_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.value === "all" || (status !== "all" && option.value !== status)
                          ? option.label
                          : `${option.label} (${statusCounts[option.value] ?? 0})`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="la-select">
                  <span className="sr-only">Leave type</span>
                  <select value={leaveTypeId} onChange={(e) => setLeaveTypeId(e.target.value)}>
                    <option value="">All leave types</option>
                    {typeOrder.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
                {departments.length ? (
                  <label className="la-select">
                    <span className="sr-only">Department</span>
                    <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                      <option value="">All departments</option>
                      {departments.map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </>
            ) : null}
          </div>
        </div>

        {hasFilters ? (
          <div className="lt-active-filters">
            <span className="muted">
              {tile ? (
                <>
                  Showing <strong>{TILE_LABELS[tile].toLowerCase()}</strong>
                </>
              ) : (
                "Filters applied"
              )}
            </span>
            <button type="button" className="lt-clear" onClick={clearFilters}>
              <X size={13} aria-hidden /> Clear filters
            </button>
          </div>
        ) : null}

        {!rangeValid ? (
          <p className="muted la-empty">Choose a start date on or before the end date.</p>
        ) : loadingRows && !rows ? (
          <LoadingMark label="Loading leave" />
        ) : filtered.length ? (
          <>
            <div
              ref={tableContainerRef}
              className={`data-table-wrap${loadingRows ? " lt-refreshing" : ""}`}
            >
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
                    {canApprove || canEdit || canCancel ? (
                      <th className="lt-actions-col">Actions</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr
                      key={row.id}
                      className="lt-row"
                      tabIndex={0}
                      onClick={() => openRow(row)}
                      onKeyDown={(event) => {
                        if (event.target !== event.currentTarget) return;
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          openRow(row);
                        }
                      }}
                    >
                      <td>
                        <Person row={row} />
                      </td>
                      <td>{row.membership?.departmentName || <span className="muted">—</span>}</td>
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
                      {canApprove || canEdit || canCancel ? (
                        <td className="lt-actions-col">
                          <span className="lt-row-actions">
                            {canApprove && row.status === "pending" ? (
                              <>
                                <button
                                  type="button"
                                  className="lt-icon-btn is-approve"
                                  aria-label={`Approve leave for ${personName(row)}`}
                                  title="Approve"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setApproving(row);
                                  }}
                                >
                                  <Check size={15} aria-hidden />
                                </button>
                                <button
                                  type="button"
                                  className="lt-icon-btn is-reject"
                                  aria-label={`Reject leave for ${personName(row)}`}
                                  title="Reject"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    setSelected({ row, focusReject: true });
                                  }}
                                >
                                  <X size={15} aria-hidden />
                                </button>
                              </>
                            ) : null}
                            {canEdit && row.status === "pending" ? (
                              <button
                                type="button"
                                className="lt-icon-btn"
                                aria-label={`Edit leave for ${personName(row)}`}
                                title="Edit"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setEditingRow(row);
                                }}
                              >
                                <Pencil size={15} aria-hidden />
                              </button>
                            ) : null}
                            {canCancel &&
                            (row.status === "pending" || row.status === "approved") ? (
                              <button
                                type="button"
                                className="lt-icon-btn is-reject"
                                aria-label={`Cancel leave for ${personName(row)}`}
                                title="Cancel leave"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setCancellingRow(row);
                                }}
                              >
                                <Ban size={15} aria-hidden />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              className="lt-icon-btn"
                              aria-label={`View leave for ${personName(row)}`}
                              title="View"
                              onClick={(event) => {
                                event.stopPropagation();
                                openRow(row);
                              }}
                            >
                              <Eye size={15} aria-hidden />
                            </button>
                          </span>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {filtered.length > 0 ? (
              <footer className="la-table-foot">
                <span>
                  Showing {(currentPage - 1) * pageSize + 1}–
                  {Math.min(currentPage * pageSize, filtered.length)} of {filtered.length}
                  {rows && rows.length >= LIST_LIMIT
                    ? ` · only the first ${LIST_LIMIT} requests are loaded, narrow the period to see more`
                    : ""}
                </span>
                <div className="la-pager">
                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    <ChevronLeft size={16} aria-hidden />
                  </button>
                  <span className="la-page-btn la-pager-btn is-active" aria-current="page">
                    {currentPage}
                  </span>
                  <button
                    type="button"
                    aria-label="Next page"
                    disabled={currentPage >= pageCount}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    <ChevronRight size={16} aria-hidden />
                  </button>
                </div>
              </footer>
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
      </section>

      {selected ? (
        <LeaveRequestModal
          request={selected.row}
          today={today}
          canApprove={canApprove}
          canEdit={canEdit}
          canCancel={canCancel}
          canRecord={canRecord}
          focusReject={selected.focusReject}
          colorFor={colorFor}
          onDecided={refresh}
          onClose={closeDrawer}
          onEdit={(row) => setEditingRow(row)}
          onCancel={(row) => setCancellingRow(row)}
        />
      ) : null}

      <ConfirmDialog
        open={Boolean(approving)}
        title="Approve this leave?"
        description={
          approving
            ? `${personName(approving)} · ${approving.leaveType?.name ?? "Leave"} · ${formatRange(approving.startDate, approving.endDate)} (${formatDays(approving.dayCount)})`
            : undefined
        }
        confirmLabel="Approve"
        busy={approvingBusy}
        onClose={() => !approvingBusy && setApproving(null)}
        onConfirm={() => void confirmApprove()}
      />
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
    setStartDate(request.startDate);
    setEndDate(request.endDate);
    setReason(request.reason || "");
  }, [request]);

  const handleSubmit = async () => {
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
      <div className="form-grid">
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
