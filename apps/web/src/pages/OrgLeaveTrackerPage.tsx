import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  CalendarClock,
  CalendarDays,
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
import type { LeaveRequest } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";

const LIST_LIMIT = 1000;
const PAGE_SIZE = 12;

type Period = "today" | "week" | "month" | "next30" | "last30" | "year" | "custom";
type StatusFilter = "all" | "approved" | "pending" | "rejected" | "cancelled";
type DateRange = { from: string; to: string };

const PERIOD_OPTIONS: Array<{ value: Period; label: string }> = [
  { value: "today", label: "Today" },
  { value: "week", label: "This week" },
  { value: "month", label: "This month" },
  { value: "next30", label: "Next 30 days" },
  { value: "last30", label: "Last 30 days" },
  { value: "year", label: "This year" },
  { value: "custom", label: "Custom range" },
];

const STATUS_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: "all", label: "All statuses" },
  { value: "approved", label: "Approved" },
  { value: "pending", label: "Pending" },
  { value: "rejected", label: "Rejected" },
  { value: "cancelled", label: "Cancelled" },
];

const TYPE_COLORS = ["#2563eb", "#0f766e", "#7c3aed", "#c2410c", "#be185d", "#4d7c0f", "#0369a1"];

const pad = (n: number) => String(n).padStart(2, "0");
const toIso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const fromIso = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
};
const addDays = (iso: string, days: number) => {
  const d = fromIso(iso);
  d.setDate(d.getDate() + days);
  return toIso(d);
};
const monthRange = (month: string): DateRange => {
  const [y, m] = month.split("-").map(Number);
  return {
    from: toIso(new Date(y ?? 1970, (m ?? 1) - 1, 1)),
    to: toIso(new Date(y ?? 1970, m ?? 1, 0)),
  };
};
const shiftMonth = (month: string, delta: number) => {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y ?? 1970, (m ?? 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

const periodRange = (period: Period, today: string, custom: DateRange): DateRange => {
  switch (period) {
    case "today":
      return { from: today, to: today };
    case "week": {
      const offset = (fromIso(today).getDay() + 6) % 7;
      const from = addDays(today, -offset);
      return { from, to: addDays(from, 6) };
    }
    case "month":
      return monthRange(today.slice(0, 7));
    case "next30":
      return { from: today, to: addDays(today, 30) };
    case "last30":
      return { from: addDays(today, -30), to: today };
    case "year": {
      const year = today.slice(0, 4);
      return { from: `${year}-01-01`, to: `${year}-12-31` };
    }
    case "custom":
      return custom;
  }
};

const formatDay = (iso: string, withYear = true) =>
  fromIso(iso).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
  });

const formatWeekday = (iso: string) =>
  fromIso(iso).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });

const formatDateTime = (value: string) =>
  new Date(value).toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const formatRange = (start: string, end: string) => {
  if (start === end) return formatDay(start);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return `${formatDay(start, !sameYear)} – ${formatDay(end)}`;
};

const formatDays = (value: string | number) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  const text = Number.isInteger(n) ? String(n) : n.toFixed(1).replace(/\.0$/, "");
  return `${text} ${n === 1 ? "day" : "days"}`;
};

const halfLabel = (value: string | null) =>
  value === "am" ? "first half" : value === "pm" ? "second half" : null;

const halfNote = (row: LeaveRequest) => {
  const start = halfLabel(row.startHalfDay);
  const end = halfLabel(row.endHalfDay);
  if (row.startDate === row.endDate) return start ? `Half day, ${start}` : null;
  const parts = [start ? `starts ${start}` : null, end ? `ends ${end}` : null].filter(Boolean);
  return parts.length ? parts.join(", ").replace(/^./, (c) => c.toUpperCase()) : null;
};

const statusLabel = (status: string) => status.charAt(0).toUpperCase() + status.slice(1);
const statusClass = (status: string) => (status === "cancelled" ? "is-muted" : `is-${status}`);

const personName = (row: LeaveRequest) => row.membership?.name || "Employee";

const personSub = (row: LeaveRequest) =>
  [
    row.membership?.designationName,
    row.membership?.employeeNumber ? `#${row.membership.employeeNumber}` : null,
  ]
    .filter(Boolean)
    .join(" · ");

const isOngoing = (row: LeaveRequest, today: string) =>
  row.status === "approved" && row.startDate <= today && row.endDate >= today;

const csvCell = (value: string | number | null | undefined) => {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

function Person({ row, compact = false }: { row: LeaveRequest; compact?: boolean }) {
  const sub = personSub(row);
  return (
    <span className={`lt-person${compact ? " is-compact" : ""}`}>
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
  onClick,
}: {
  icon: ReactNode;
  tone: string;
  value: number;
  label: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`la-stat lt-stat is-${tone}`} onClick={onClick}>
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
    return [...map.values()].sort((a, b) => personName(a.first).localeCompare(personName(b.first)));
  }, [rows, from, to]);

  if (!people.length) {
    return <p className="muted la-empty">Nobody matching these filters is on leave this month.</p>;
  }

  return (
    <div className="lt-cal-wrap">
      <table className="lt-cal">
        <thead>
          <tr>
            <th className="lt-cal-name" scope="col">
              Employee
            </th>
            {days.map((day) => {
              const dow = fromIso(day).getDay();
              return (
                <th
                  key={day}
                  scope="col"
                  className={`${dow === 0 || dow === 6 ? "is-weekend" : ""}${day === today ? " is-today" : ""}`}
                >
                  <span>{fromIso(day).toLocaleDateString("en-GB", { weekday: "narrow" })}</span>
                  <strong>{Number(day.slice(8))}</strong>
                </th>
              );
            })}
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
                const dow = fromIso(day).getDay();
                const half =
                  row &&
                  ((day === row.startDate && row.startHalfDay) ||
                    (day === row.endDate && row.endHalfDay));
                return (
                  <td
                    key={day}
                    className={`${dow === 0 || dow === 6 ? "is-weekend" : ""}${day === today ? " is-today" : ""}`}
                  >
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

function LeaveDetailDrawer({
  row,
  today,
  colorFor,
  onClose,
}: {
  row: LeaveRequest;
  today: string;
  colorFor: (leaveTypeId: string) => string;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  const department = row.membership?.departmentName;
  const decided = row.status === "approved" || row.status === "rejected";

  return createPortal(
    <div
      className="guide-overlay is-drawer is-pinned"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        className="guide-modal is-drawer lt-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lt-drawer-title"
      >
        <header className="lt-drawer-head">
          <PersonAvatar
            firstName={row.membership?.firstName ?? personName(row)}
            lastName={row.membership?.lastName ?? undefined}
            avatarUrl={row.membership?.avatarUrl}
            size="lg"
          />
          <div className="lt-drawer-title">
            <h2 id="lt-drawer-title">{personName(row)}</h2>
            <p>{[personSub(row), department].filter(Boolean).join(" · ") || "Employee"}</p>
          </div>
          <button type="button" className="guide-modal-close" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="lt-drawer-body">
          <div className="lt-drawer-tags">
            <span className={`la-status ${statusClass(row.status)}`}>
              {statusLabel(row.status)}
            </span>
            <span className="lt-type">
              <i style={{ background: colorFor(row.leaveTypeId) }} aria-hidden />
              {row.leaveType?.name ?? "Leave"}
            </span>
            {isOngoing(row, today) ? <span className="lt-ongoing">On leave today</span> : null}
          </div>

          <dl className="lt-facts">
            <div>
              <dt>From</dt>
              <dd>
                {formatWeekday(row.startDate)}
                {halfLabel(row.startHalfDay) ? <small>{halfLabel(row.startHalfDay)}</small> : null}
              </dd>
            </div>
            <div>
              <dt>To</dt>
              <dd>
                {formatWeekday(row.endDate)}
                {halfLabel(row.endHalfDay) ? <small>{halfLabel(row.endHalfDay)}</small> : null}
              </dd>
            </div>
            <div>
              <dt>Duration</dt>
              <dd>{formatDays(row.dayCount)}</dd>
            </div>
            <div>
              <dt>Balance when applied</dt>
              <dd>{formatDays(row.balanceAtSubmit)}</dd>
            </div>
          </dl>

          <section className="lt-drawer-section">
            <h3>Reason</h3>
            <p className={row.reason ? "" : "muted"}>{row.reason || "No reason given."}</p>
          </section>

          <section className="lt-drawer-section">
            <h3>History</h3>
            <ol className="lt-timeline">
              <li>
                <strong>Applied</strong>
                <span>{formatDateTime(row.createdAt)}</span>
              </li>
              {decided ? (
                <li className={row.status === "rejected" ? "is-rejected" : "is-approved"}>
                  <strong>
                    {row.status === "approved" ? "Approved" : "Rejected"}
                    {row.approvedByName ? ` by ${row.approvedByName}` : ""}
                  </strong>
                  {row.approvedAt ? <span>{formatDateTime(row.approvedAt)}</span> : null}
                  {row.decisionNote ? <em>“{row.decisionNote}”</em> : null}
                </li>
              ) : null}
              {row.status === "pending" ? (
                <li className="is-pending">
                  <strong>Waiting for approval</strong>
                  <span>Decide it from Approvals.</span>
                </li>
              ) : null}
              {row.status === "cancelled" ? (
                <li className="is-muted">
                  <strong>
                    Cancelled{row.cancelledByName ? ` by ${row.cancelledByName}` : ""}
                  </strong>
                  {row.cancelledAt ? <span>{formatDateTime(row.cancelledAt)}</span> : null}
                  {row.cancelReason ? <em>“{row.cancelReason}”</em> : null}
                </li>
              ) : null}
            </ol>
          </section>
        </div>

        <footer className="lt-drawer-foot">
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </footer>
      </aside>
    </div>,
    document.body,
  );
}

export default function OrgLeaveTrackerPage() {
  const { showError } = useAppSnackbar();
  const today = useMemo(() => toIso(new Date()), []);
  const thisMonth = today.slice(0, 7);

  const [view, setView] = useState<"list" | "calendar">("list");
  const [period, setPeriod] = useState<Period>("month");
  const [custom, setCustom] = useState<DateRange>({ from: today, to: addDays(today, 30) });
  const [month, setMonth] = useState(thisMonth);
  const [status, setStatus] = useState<StatusFilter>("all");
  const [leaveTypeId, setLeaveTypeId] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [query, setQuery] = useState("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [loadingRows, setLoadingRows] = useState(true);
  const [summary, setSummary] = useState<{
    approved: LeaveRequest[];
    pending: LeaveRequest[];
  } | null>(null);
  const [selected, setSelected] = useState<LeaveRequest | null>(null);
  const closeDrawer = useCallback(() => setSelected(null), []);

  const range = view === "calendar" ? monthRange(month) : periodRange(period, today, custom);
  const rangeValid = Boolean(range.from && range.to && range.from <= range.to);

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
  }, [today, thisMonth, showError]);

  useEffect(() => {
    if (!rangeValid) return;
    let cancelled = false;
    setLoadingRows(true);
    void api<{ success: true; data: LeaveRequest[] }>(
      `/api/org/leave/requests?from=${range.from}&to=${range.to}&limit=${LIST_LIMIT}`,
    )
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
  }, [range.from, range.to, rangeValid, showError]);

  useEffect(() => {
    setPage(1);
  }, [range.from, range.to, status, leaveTypeId, departmentId, query, view]);

  const stats = useMemo(() => {
    if (!summary) return null;
    const current = monthRange(thisMonth);
    const soon = addDays(today, 7);
    const approved = summary.approved;
    return {
      today: approved.filter((r) => r.startDate <= today && r.endDate >= today),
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
    for (const row of [...(summary?.approved ?? []), ...(rows ?? [])]) {
      if (!map.has(row.leaveTypeId)) map.set(row.leaveTypeId, row.leaveType?.name ?? "Leave");
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [summary, rows]);

  const colorFor = useMemo(() => {
    const index = new Map(typeOrder.map(([id], i) => [id, i]));
    return (id: string) => TYPE_COLORS[(index.get(id) ?? 0) % TYPE_COLORS.length]!;
  }, [typeOrder]);

  const departments = useMemo(() => {
    const map = new Map<string, string>();
    for (const row of rows ?? []) {
      const id = row.membership?.departmentId;
      if (id && !map.has(id)) map.set(id, row.membership?.departmentName ?? "Department");
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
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
    return list.sort(
      (a, b) =>
        dir * a.startDate.localeCompare(b.startDate) || personName(a).localeCompare(personName(b)),
    );
  }, [baseFiltered, status, view, sortDir]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const hasFilters = Boolean(status !== "all" || leaveTypeId || departmentId || query.trim());

  const clearFilters = () => {
    setStatus("all");
    setLeaveTypeId("");
    setDepartmentId("");
    setQuery("");
  };

  const focus = (next: { period: Period; status: StatusFilter; custom?: DateRange }) => {
    clearFilters();
    setView("list");
    setPeriod(next.period);
    setStatus(next.status);
    if (next.custom) setCustom(next.custom);
  };

  const showPending = () => {
    const pending = stats?.pending ?? [];
    if (!pending.length) {
      focus({ period: "next30", status: "pending" });
      return;
    }
    const from = pending.reduce((min, r) => (r.startDate < min ? r.startDate : min), today);
    const to = pending.reduce((max, r) => (r.endDate > max ? r.endDate : max), today);
    focus({ period: "custom", status: "pending", custom: { from, to } });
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
      "Days",
      "Status",
      "Applied on",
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
        row.dayCount,
        row.status,
        row.createdAt.slice(0, 10),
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
    link.download = `leave-${range.from}-to-${range.to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const monthLabel = fromIso(`${month}-01`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="lt-page">
      <div className="la-stat-grid lt-stat-grid">
        <StatTile
          icon={<UserRound size={18} />}
          tone="blue"
          value={stats?.today.length ?? 0}
          label="On leave today"
          onClick={() => focus({ period: "today", status: "approved" })}
        />
        <StatTile
          icon={<CalendarClock size={18} />}
          tone="teal"
          value={stats?.soon.length ?? 0}
          label="Starting in the next 7 days"
          onClick={() =>
            focus({
              period: "custom",
              status: "approved",
              custom: { from: addDays(today, 1), to: addDays(today, 7) },
            })
          }
        />
        <StatTile
          icon={<Hourglass size={18} />}
          tone="amber"
          value={stats?.pending.length ?? 0}
          label="Waiting for approval"
          onClick={showPending}
        />
        <StatTile
          icon={<Users size={18} />}
          tone="violet"
          value={stats?.awayThisMonth ?? 0}
          label="People away this month"
          onClick={() => focus({ period: "month", status: "approved" })}
        />
      </div>

      <section className="la-panel lt-away">
        <div className="la-panel-toolbar">
          <h2>Away today</h2>
          <span className="muted lt-away-date">{formatWeekday(today)}</span>
        </div>
        {!stats ? (
          <p className="muted la-empty">Loading…</p>
        ) : stats.today.length ? (
          <ul className="lt-away-list">
            {stats.today.map((row) => (
              <li key={row.id}>
                <button type="button" onClick={() => setSelected(row)}>
                  <Person row={row} compact />
                  <span className="lt-away-meta">
                    <span className="lt-type">
                      <i style={{ background: colorFor(row.leaveTypeId) }} aria-hidden />
                      {row.leaveType?.name ?? "Leave"}
                    </span>
                    <span className="muted">
                      {row.endDate === today
                        ? (halfNote(row) ?? "Last day today")
                        : `Until ${formatDay(row.endDate, false)}`}
                    </span>
                  </span>
                </button>
              </li>
            ))}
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
              <select value={period} onChange={(e) => setPeriod(e.target.value as Period)}>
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
                  onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
                />
              </label>
              <span aria-hidden>–</span>
              <label>
                <span className="sr-only">To</span>
                <input
                  type="date"
                  value={custom.to}
                  min={custom.from || undefined}
                  onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
                />
              </label>
            </div>
          ) : null}
          <label className="la-select">
            <span className="sr-only">Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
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
          {hasFilters ? (
            <button type="button" className="text-btn lt-clear" onClick={clearFilters}>
              Clear filters
            </button>
          ) : null}
        </div>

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
              onSelect={setSelected}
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
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((row) => (
                    <tr
                      key={row.id}
                      className="lt-row"
                      tabIndex={0}
                      onClick={() => setSelected(row)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          setSelected(row);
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
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <footer className="la-table-foot">
              <span>
                Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, filtered.length)}{" "}
                of {filtered.length}
                {rows && rows.length >= LIST_LIMIT
                  ? ` · only the first ${LIST_LIMIT} requests in this period are shown, narrow the period to see more`
                  : ""}
              </span>
              {pageCount > 1 ? (
                <div className="la-pager">
                  <button
                    type="button"
                    aria-label="Previous page"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                  >
                    <ChevronLeft size={16} aria-hidden />
                  </button>
                  <span className="lt-page-label">
                    {page} / {pageCount}
                  </span>
                  <button
                    type="button"
                    aria-label="Next page"
                    disabled={page >= pageCount}
                    onClick={() => setPage((p) => p + 1)}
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
        <LeaveDetailDrawer row={selected} today={today} colorFor={colorFor} onClose={closeDrawer} />
      ) : null}
    </div>
  );
}
