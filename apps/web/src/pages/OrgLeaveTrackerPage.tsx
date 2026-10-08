import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import {
  CalendarClock,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Hourglass,
  List,
  Search,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  LEAVE_TYPE_COLORS,
  addDays,
  formatDay,
  formatDays,
  formatRange,
  formatWeekday,
  fromIso,
  halfNote,
  isOngoing,
  monthRange,
  periodRange,
  personName,
  personSub,
  shiftMonth,
  statusClass,
  statusLabel,
  toIso,
  type DateRange,
  type Period,
} from "../lib/leave-tracker";
import type { LeaveRequest } from "../lib/types";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import LeaveRequestModal from "../ui/LeaveRequestModal";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";

const LIST_LIMIT = 1000;
const PAGE_SIZE = 12;
const AWAY_PREVIEW = 8;

type StatusFilter = "all" | "approved" | "pending" | "rejected" | "cancelled";
type Tile = "today" | "soon" | "pending" | "month";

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
  soon: "Starting in the next 7 days",
  pending: "Waiting for approval",
  month: "People away this month",
};

const awayUntil = (row: LeaveRequest, today: string) => {
  if (row.startDate === today && row.endDate === today) return halfNote(row) ?? "Today only";
  if (row.endDate === today) return "Last day today";
  return `Until ${formatWeekday(row.endDate)}`;
};

const csvCell = (value: string | number | null | undefined) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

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

function LeaveCalendar({
  month,
  rows,
  today,
  colorFor,
  onSelect,
}: {
  month: string;
  rows: LeaveRequest[];
  today: string;
  colorFor: (leaveTypeId: string) => string;
  onSelect: (row: LeaveRequest) => void;
}) {
  const { from, to } = monthRange(month);
  const days = useMemo(() => {
    const list: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) list.push(d);
    return list;
  }, [from, to]);

  const people = useMemo(() => {
    const map = new Map<string, { first: LeaveRequest; cells: Map<string, LeaveRequest> }>();
    for (const row of rows) {
      const entry = map.get(row.membershipId) ?? { first: row, cells: new Map() };
      const start = row.startDate > from ? row.startDate : from;
      const end = row.endDate < to ? row.endDate : to;
      for (let d = start; d <= end; d = addDays(d, 1)) {
        if (!entry.cells.has(d)) entry.cells.set(d, row);
      }
      map.set(row.membershipId, entry);
    }
    return [...map.values()].toSorted((a, b) =>
      personName(a.first).localeCompare(personName(b.first)),
    );
  }, [rows, from, to]);

  if (!people.length) {
    return <p className="muted la-empty">Nobody matching these filters is on leave this month.</p>;
  }

  const dayClass = (day: string) => {
    const dow = fromIso(day).getDay();
    return `${dow === 0 || dow === 6 ? "is-weekend" : ""}${day === today ? " is-today" : ""}`;
  };

  return (
    <div className="lt-cal-wrap">
      <table className="lt-cal">
        <thead>
          <tr>
            <th className="lt-cal-name" scope="col">
              Employee
            </th>
            {days.map((day) => (
              <th key={day} scope="col" className={dayClass(day)}>
                <span>{fromIso(day).toLocaleDateString("en-GB", { weekday: "narrow" })}</span>
                <strong>{Number(day.slice(8))}</strong>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {people.map(({ first, cells }) => (
            <tr key={first.membershipId}>
              <th className="lt-cal-name" scope="row">
                <Person row={first} compact />
              </th>
              {days.map((day) => {
                const row = cells.get(day);
                const half =
                  row &&
                  ((day === row.startDate && row.startHalfDay) ||
                    (day === row.endDate && row.endHalfDay));
                return (
                  <td key={day} className={dayClass(day)}>
                    {row ? (
                      <button
                        type="button"
                        className={`lt-cal-cell is-${row.status}${half ? " is-half" : ""}`}
                        style={{ ["--lt-type" as string]: colorFor(row.leaveTypeId) }}
                        title={`${personName(row)} · ${row.leaveType?.name ?? "Leave"} · ${formatRange(row.startDate, row.endDate)} · ${statusLabel(row.status)}`}
                        aria-label={`${personName(row)}, ${row.leaveType?.name ?? "leave"} on ${formatDay(day)}, ${row.status}`}
                        onClick={() => onSelect(row)}
                      />
                    ) : null}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function OrgLeaveTrackerPage({ canApprove }: { canApprove: boolean }) {
  const { showError, showSuccess } = useAppSnackbar();
  const today = useMemo(() => toIso(new Date()), []);
  const thisMonth = today.slice(0, 7);
  const defaultCustom = useMemo(() => ({ from: today, to: addDays(today, 30) }), [today]);

  const [view, setView] = useState<"list" | "calendar">("list");
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState<DateRange>(defaultCustom);
  const [month, setMonth] = useState(thisMonth);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [query, setQuery] = useState("");
  const [tile, setTile] = useState<Tile | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [loadingRows, setLoadingRows] = useState(true);
  const [summary, setSummary] = useState<{
    approved: LeaveRequest[];
    pending: LeaveRequest[];
  } | null>(null);
  const [selected, setSelected] = useState<{ row: LeaveRequest; focusReject: boolean } | null>(
    null,
  );
  const [approving, setApproving] = useState<LeaveRequest | null>(null);
  const [approvingBusy, setApprovingBusy] = useState(false);

  const closeDrawer = useCallback(() => setSelected(null), []);
  const openRow = useCallback((row: LeaveRequest) => setSelected({ row, focusReject: false }), []);
  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);

  const range = view === "calendar" ? monthRange(month) : periodRange(period, today, custom);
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
    ])
      .then(([approved, pending]) => {
        if (!cancelled) setSummary({ approved: approved.data, pending: pending.data });
      })
      .catch((err) => {
        if (!cancelled) showError(err instanceof Error ? err.message : "Could not load leave.");
      });
    return () => {
      cancelled = true;
    };
  }, [today, thisMonth, reloadKey, showError]);

  useEffect(() => {
    if (!rangeValid) return;
    let cancelled = false;
    setLoadingRows(true);
    const params = new URLSearchParams({ limit: String(LIST_LIMIT) });
    if (rangeFrom) params.set("from", rangeFrom);
    if (rangeTo) params.set("to", rangeTo);
    void api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests?${params}`)
      .then((body) => {
        if (!cancelled) setRows(body.data);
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
  }, [rangeFrom, rangeTo, rangeValid, reloadKey, showError]);

  useEffect(() => {
    setPage(1);
  }, [rangeFrom, rangeTo, status, leaveTypeId, departmentId, query, view]);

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

  const typeOrder = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of [
      ...(summary?.approved ?? []),
      ...(summary?.pending ?? []),
      ...(rows ?? []),
    ]) {
      if (!map.has(row.leaveTypeId)) map.set(row.leaveTypeId, row.leaveType?.name ?? "Leave");
    }
    return [...map.entries()].toSorted((a, b) => a[1].localeCompare(b[1]));
  }, [summary, rows]);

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

  const filtered = useMemo(() => {
    const list = baseFiltered.filter((row) =>
      status === "all"
        ? view === "list" || row.status === "approved" || row.status === "pending"
        : row.status === status,
    );
    const dir = sortDir === "asc" ? 1 : -1;
    return list.toSorted(
      (a, b) =>
        dir * a.startDate.localeCompare(b.startDate) || personName(a).localeCompare(personName(b)),
    );
  }, [baseFiltered, status, view, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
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
    setView("list");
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

  const exportCsv = () => {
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
        row.createdAt.slice(0, 10),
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
    link.download = range ? `leave-${range.from}-to-${range.to}.csv` : "leave-all.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const monthLabel = fromIso(`${month}-01`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  const awayToday = stats?.today ?? [];
  const awayPreview =
    awayToday.length > AWAY_PREVIEW ? awayToday.slice(0, AWAY_PREVIEW - 1) : awayToday;
  const awayHidden = awayToday.length - awayPreview.length;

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

      <section className="la-panel lt-away">
        <div className="la-panel-toolbar">
          <h2>
            Away today
            {awayToday.length ? <span className="lt-count">{awayToday.length}</span> : null}
          </h2>
          <div className="lt-toolbar-actions">
            <span className="muted lt-away-date">{formatWeekday(today, true)}</span>
            {awayToday.length ? (
              <button type="button" className="text-btn" onClick={() => applyTile("today")}>
                View in list
              </button>
            ) : null}
          </div>
        </div>
        {!stats ? (
          <p className="muted la-empty">Loading…</p>
        ) : awayToday.length ? (
          <ul className="lt-away-list">
            {awayPreview.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className="lt-away-card"
                  style={{ ["--lt-type" as string]: colorFor(row.leaveTypeId) }}
                  onClick={() => openRow(row)}
                >
                  <PersonAvatar
                    firstName={row.membership?.firstName ?? personName(row)}
                    lastName={row.membership?.lastName ?? undefined}
                    avatarUrl={row.membership?.avatarUrl}
                    size="md"
                  />
                  <span className="lt-away-copy">
                    <strong>{personName(row)}</strong>
                    <span className="lt-away-sub">
                      <i aria-hidden />
                      <span>{row.leaveType?.name ?? "Leave"}</span>
                      <span aria-hidden>·</span>
                      <span>{awayUntil(row, today)}</span>
                    </span>
                  </span>
                </button>
              </li>
            ))}
            {awayHidden > 0 ? (
              <li>
                <button
                  type="button"
                  className="lt-away-card lt-away-more"
                  onClick={() => applyTile("today")}
                >
                  <strong>+{awayHidden} more</strong>
                  <span>See everyone away today</span>
                </button>
              </li>
            ) : null}
          </ul>
        ) : (
          <p className="muted la-empty">Everyone in your scope is working today.</p>
        )}
      </section>

      <section className="la-panel">
        <div className="la-panel-toolbar">
          <h2>
            Leave requests
            {rows ? <span className="lt-count">{filtered.length}</span> : null}
          </h2>
          <div className="lt-toolbar-actions">
            <div className="la-pill-switch" role="tablist" aria-label="View">
              <button
                type="button"
                role="tab"
                aria-selected={view === "list"}
                className={`la-switch-btn${view === "list" ? " is-active" : ""}`}
                onClick={() => setView("list")}
              >
                <List size={14} aria-hidden /> List
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === "calendar"}
                className={`la-switch-btn${view === "calendar" ? " is-active" : ""}`}
                onClick={() => setView("calendar")}
              >
                <CalendarDays size={14} aria-hidden /> Calendar
              </button>
            </div>
            {view === "list" ? (
              <Button type="button" variant="ghost" onClick={exportCsv} disabled={!filtered.length}>
                <Download size={15} aria-hidden /> Export CSV
              </Button>
            ) : null}
          </div>
        </div>

        <div className="la-filterbar">
          <label className="la-search">
            <Search size={14} aria-hidden />
            <span className="sr-only">Search employees</span>
            <input
              value={query}
              placeholder="Search name, ID, department…"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {view === "list" ? (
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
          ) : (
            <div className="lt-month-nav" aria-label="Month">
              <button
                type="button"
                aria-label="Previous month"
                onClick={() => setMonth((m) => shiftMonth(m, -1))}
              >
                <ChevronLeft size={16} aria-hidden />
              </button>
              <strong>{monthLabel}</strong>
              <button
                type="button"
                aria-label="Next month"
                onClick={() => setMonth((m) => shiftMonth(m, 1))}
              >
                <ChevronRight size={16} aria-hidden />
              </button>
              {month !== thisMonth ? (
                <button
                  type="button"
                  className="lt-month-today"
                  onClick={() => setMonth(thisMonth)}
                >
                  This month
                </button>
              ) : null}
            </div>
          )}
          {view === "list" && period === "custom" ? (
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
                  {option.value === "all"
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
        ) : view === "calendar" ? (
          <>
            <LeaveCalendar
              month={month}
              rows={filtered}
              today={today}
              colorFor={colorFor}
              onSelect={openRow}
            />
            <div className="lt-legend" aria-label="Legend">
              <span>
                <i className="lt-cal-cell is-approved" aria-hidden /> Approved
              </span>
              <span>
                <i className="lt-cal-cell is-pending" aria-hidden /> Pending
              </span>
              <span>
                <i className="lt-cal-cell is-approved is-half" aria-hidden /> Half day
              </span>
              <span className="muted">Colour shows the leave type. Select a day for details.</span>
            </div>
          </>
        ) : filtered.length ? (
          <>
            <div className={`data-table-wrap${loadingRows ? " lt-refreshing" : ""}`}>
              <table className="data-table la-table lt-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Leave type</th>
                    <th aria-sort={sortDir === "asc" ? "ascending" : "descending"}>
                      <button
                        type="button"
                        className="lt-sort"
                        onClick={() => setSortDir((d) => (d === "asc" ? "desc" : "asc"))}
                      >
                        Dates {sortDir === "asc" ? "↑" : "↓"}
                      </button>
                    </th>
                    <th className="lt-num">Days</th>
                    <th>Status</th>
                    <th>Applied</th>
                    {canApprove ? (
                      <th className="lt-actions-col">
                        <span className="sr-only">Actions</span>
                      </th>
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
                          <span>
                            {formatRange(row.startDate, row.endDate)}
                            {isOngoing(row, today) ? (
                              <span className="lt-ongoing">Today</span>
                            ) : null}
                          </span>
                          {halfNote(row) ? <small>{halfNote(row)}</small> : null}
                        </span>
                      </td>
                      <td className="lt-num">{formatDays(row.dayCount)}</td>
                      <td>
                        <span className={`la-status ${statusClass(row.status)}`}>
                          {statusLabel(row.status)}
                        </span>
                      </td>
                      <td className="muted">{formatDay(row.createdAt.slice(0, 10))}</td>
                      {canApprove ? (
                        <td className="lt-actions-col">
                          {row.status === "pending" ? (
                            <span className="lt-row-actions">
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
                            </span>
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="la-table-foot">
              <span>
                Showing {(currentPage - 1) * PAGE_SIZE + 1}–
                {Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length}
                {rows && rows.length >= LIST_LIMIT
                  ? ` · only the first ${LIST_LIMIT} requests are loaded, narrow the period to see more`
                  : ""}
              </span>
              {pageCount > 1 ? (
                <div className="la-pager">
                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    <ChevronLeft size={16} aria-hidden />
                  </button>
                  <span className="lt-page-label">
                    {currentPage} / {pageCount}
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
              ) : null}
            </footer>
          </>
        ) : (
          <div className="lt-empty">
            <p>
              {hasFilters ? "No leave matches these filters." : "No leave requests in this period."}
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
          focusReject={selected.focusReject}
          colorFor={colorFor}
          onSelect={openRow}
          onDecided={refresh}
          onClose={closeDrawer}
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
    </div>
  );
}
