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
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  filterAndSortLeaveExportRows,
  leaveExportActionAvailable,
  leaveExportEligibleRows,
  leaveExportListParams,
  leaveExportRowsMatch,
} from "../lib/leave-export";
import TrackerFilterDrawer, { TrackerFilterField } from "../ui/TrackerFilterDrawer";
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
import Button from "../ui/Button";
import CompactTableDetails from "../ui/CompactTableDetails";
import CsvExportDialog from "../ui/CsvExportDialog";
import LeaveRequestModal, { LeaveDecisionDialog } from "../ui/LeaveRequestModal";
import LoadingMark from "../ui/LoadingMark";
import FromEntityTag from "../ui/FromEntityTag";
import { PersonAvatar } from "../ui/PersonAvatar";
import TablePagination from "../ui/TablePagination";
import SearchField from "../ui/SearchField";

const LIST_LIMIT = 1000;
const PAGE_SIZE = 10;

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
  canExport,
  canRecord = false,
  onAdjustBalance,
  enabled = true,
  membershipId,
  organizationContextKey = "",
  authorizationContextKey = "",
  refreshSignal = 0,
}: {
  canApprove: boolean;
  canEdit?: boolean;
  canCancel?: boolean;
  canExport: boolean;
  canRecord?: boolean;
  onAdjustBalance?: () => void;
  enabled?: boolean;
  membershipId?: string;
  organizationContextKey?: string;
  authorizationContextKey?: string;
  refreshSignal?: number;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [csvOpen, setCsvOpen] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [preparedExport, setPreparedExport] = useState<{
    contextKey: string;
    rows: LeaveRequest[];
  } | null>(null);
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
  const [page, setPage] = useState(1);
  const [reloadKey, setReloadKey] = useState(0);
  const [rows, setRows] = useState<LeaveRequest[] | null>(null);
  const [rowsContext, setRowsContext] = useState("");
  const [loadingRows, setLoadingRows] = useState(true);
  const [autoApproval, setAutoApproval] = useState(false);
  const [summary, setSummary] = useState<{
    approved: LeaveRequest[];
    pending: LeaveRequest[];
  } | null>(null);
  const [summaryContext, setSummaryContext] = useState("");
  const dataContext = `${organizationContextKey}|${membershipId ?? "all"}|${authorizationContextKey}|${refreshSignal}`;
  const visibleRows = rowsContext === dataContext ? rows : null;
  const visibleSummary = summaryContext === dataContext ? summary : null;
  const [selected, setSelected] = useState<{
    row: LeaveRequest;
    mode: "view" | "review";
  } | null>(null);
  const [approving, setApproving] = useState<LeaveRequest | null>(null);
  const [approvingBusy, setApprovingBusy] = useState(false);
  const overlayContextKey = `${organizationContextKey}|${canApprove}|${canExport}|${canRecord}`;
  const previousOverlayContext = useRef(overlayContextKey);

  useEffect(() => {
    if (enabled && previousOverlayContext.current === overlayContextKey) return;
    previousOverlayContext.current = overlayContextKey;
    setSelected(null);
    setApproving(null);
    setCsvOpen(false);
  }, [enabled, overlayContextKey]);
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
    if (!enabled) return;
    const current = monthRange(thisMonth);
    const soon = addDays(today, 7);
    const to = current.to > soon ? current.to : soon;
    const memberParam = membershipId ? `&membershipId=${encodeURIComponent(membershipId)}` : "";
    let cancelled = false;
    void Promise.all([
      api<{ success: true; data: LeaveRequest[] }>(
        `/api/org/leave/requests?status=approved&from=${current.from}&to=${to}&limit=${LIST_LIMIT}${memberParam}`,
      ),
      api<{ success: true; data: LeaveRequest[] }>(
        `/api/org/leave/requests?status=pending&limit=${LIST_LIMIT}${memberParam}`,
      ),
      api<{ success: true; data: { autoApproval: boolean } }>("/api/org/leave/settings").catch(
        () => ({ success: true as const, data: { autoApproval: false } }),
      ),
    ])
      .then(([approved, pending, settings]) => {
        if (cancelled) return;
        setSummary({ approved: approved.data, pending: pending.data });
        setSummaryContext(dataContext);
        setAutoApproval(Boolean(settings.data?.autoApproval));
        rememberTypes([...approved.data, ...pending.data]);
      })
      .catch((err) => {
        if (!cancelled) showError(err instanceof Error ? err.message : "Could not load leave.");
      });
    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    today,
    thisMonth,
    reloadKey,
    refreshSignal,
    membershipId,
    dataContext,
    showError,
    rememberTypes,
  ]);

  useEffect(() => {
    if (!enabled) return;
    if (!rangeValid) return;
    let cancelled = false;
    setLoadingRows(true);
    const params = new URLSearchParams({ limit: String(LIST_LIMIT) });
    if (membershipId) params.set("membershipId", membershipId);
    if (rangeFrom) params.set("from", rangeFrom);
    if (rangeTo) params.set("to", rangeTo);
    if (status !== "all") params.set("status", status);
    if (leaveTypeId) params.set("leaveTypeId", leaveTypeId);
    void api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests?${params}`)
      .then((body) => {
        if (cancelled) return;
        const loadedRows = body.data.filter((row) => isLeaveTrackerVisibleStatus(row.status));
        setRows(loadedRows);
        setRowsContext(dataContext);
        rememberTypes(loadedRows);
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
  }, [
    enabled,
    rangeFrom,
    rangeTo,
    rangeValid,
    status,
    leaveTypeId,
    reloadKey,
    refreshSignal,
    membershipId,
    dataContext,
    showError,
    rememberTypes,
  ]);

  useEffect(() => {
    if (!enabled || !rangeValid) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      const params = new URLSearchParams({ limit: String(LIST_LIMIT) });
      if (membershipId) params.set("membershipId", membershipId);
      if (rangeFrom) params.set("from", rangeFrom);
      if (rangeTo) params.set("to", rangeTo);
      if (status !== "all") params.set("status", status);
      if (leaveTypeId) params.set("leaveTypeId", leaveTypeId);
      const memberParam = membershipId ? `&membershipId=${encodeURIComponent(membershipId)}` : "";
      void api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests?${params}`)
        .then((body) => {
          if (cancelled) return;
          const loadedRows = body.data.filter((row) => isLeaveTrackerVisibleStatus(row.status));
          setRows(loadedRows);
          setRowsContext(dataContext);
          rememberTypes(loadedRows);
        })
        .catch(() => undefined);
      const current = monthRange(thisMonth);
      const soon = addDays(today, 7);
      const to = current.to > soon ? current.to : soon;
      void Promise.all([
        api<{ success: true; data: LeaveRequest[] }>(
          `/api/org/leave/requests?status=approved&from=${current.from}&to=${to}&limit=${LIST_LIMIT}${memberParam}`,
        ),
        api<{ success: true; data: LeaveRequest[] }>(
          `/api/org/leave/requests?status=pending&limit=${LIST_LIMIT}${memberParam}`,
        ),
      ])
        .then(([approved, pending]) => {
          if (cancelled) return;
          setSummary({ approved: approved.data, pending: pending.data });
          setSummaryContext(dataContext);
          rememberTypes([...approved.data, ...pending.data]);
        })
        .catch(() => undefined);
    }, 20_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    enabled,
    rangeFrom,
    rangeTo,
    rangeValid,
    status,
    leaveTypeId,
    thisMonth,
    today,
    membershipId,
    dataContext,
    rememberTypes,
  ]);

  useEffect(() => {
    setPage(1);
  }, [rangeFrom, rangeTo, status, leaveTypeId, departmentId, query, membershipId, setPage]);

  const stats = useMemo(() => {
    if (!visibleSummary) return null;
    const current = monthRange(thisMonth);
    const soon = addDays(today, 7);
    const approved = visibleSummary.approved;
    return {
      today: approved
        .filter((r) => r.startDate <= today && r.endDate >= today)
        .toSorted((a, b) => personName(a).localeCompare(personName(b))),
      soon: approved.filter((r) => r.startDate > today && r.startDate <= soon),
      pending: visibleSummary.pending,
      awayThisMonth: new Set(
        approved
          .filter((r) => r.startDate <= current.to && r.endDate >= current.from)
          .map((r) => r.membershipId),
      ).size,
    };
  }, [visibleSummary, today, thisMonth]);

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
    for (const row of visibleRows ?? []) {
      const id = row.membership?.departmentId;
      if (id && !map.has(id)) map.set(id, row.membership?.departmentName ?? "Department");
    }
    return [...map.entries()].toSorted((a, b) => a[1].localeCompare(b[1]));
  }, [visibleRows]);

  const baseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (visibleRows ?? []).filter((row) => {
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
  }, [visibleRows, leaveTypeId, departmentId, query]);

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
  const filteredExportEligibleRows = useMemo(() => leaveExportEligibleRows(filtered), [filtered]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const pageRows = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
  const exportContextKey = `${dataContext}|${enabled}|${canExport}|${rangeFrom}|${rangeTo}|${status}|${leaveTypeId}|${departmentId}|${query}|${sortColumn}|${sortDir}`;
  const exportContextRef = useRef(exportContextKey);
  exportContextRef.current = exportContextKey;
  const exportRequestSeq = useRef(0);

  useEffect(() => {
    exportRequestSeq.current += 1;
    setCsvOpen(false);
    setPreparedExport(null);
    setExportBusy(false);
  }, [exportContextKey]);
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

  const eligibleRowsForCurrentExport = (candidateRows: LeaveRequest[]) =>
    leaveExportEligibleRows(
      filterAndSortLeaveExportRows(candidateRows, {
        query,
        departmentId,
        leaveTypeId,
        status,
        sortColumn,
        sortDir,
      }),
    );

  const fetchEligibleExportRows = async () => {
    const params = leaveExportListParams({
      limit: LIST_LIMIT,
      membershipId,
      from: rangeFrom,
      to: rangeTo,
      status,
      leaveTypeId,
    });
    const body = await api<{ success: true; data: LeaveRequest[] }>(
      `/api/org/leave/requests?${params}`,
    );
    return eligibleRowsForCurrentExport(body.data);
  };

  const openCsvExport = async () => {
    if (!enabled || !canExport || !filtered.length || !rangeValid) return;
    const contextKey = exportContextKey;
    const sequence = ++exportRequestSeq.current;
    setExportBusy(true);
    try {
      const freshRows = await fetchEligibleExportRows();
      if (sequence !== exportRequestSeq.current || exportContextRef.current !== contextKey) return;
      if (!freshRows.length) {
        showError("No export-eligible leave requests match the current filters.");
        return;
      }
      setPreparedExport({ contextKey, rows: freshRows });
      setCsvOpen(true);
    } catch (err) {
      if (sequence === exportRequestSeq.current && exportContextRef.current === contextKey)
        showError(err instanceof Error ? err.message : "Could not verify Leave export access.");
    } finally {
      if (sequence === exportRequestSeq.current) setExportBusy(false);
    }
  };

  const exportCsv = async (fileName: string) => {
    const prepared = preparedExport;
    if (
      !prepared ||
      prepared.contextKey !== exportContextKey ||
      exportContextRef.current !== prepared.contextKey ||
      !enabled ||
      !canExport
    )
      return;
    const sequence = ++exportRequestSeq.current;
    setExportBusy(true);
    try {
      const freshRows = await fetchEligibleExportRows();
      if (sequence !== exportRequestSeq.current || exportContextRef.current !== prepared.contextKey)
        return;
      if (!freshRows.length) {
        setCsvOpen(false);
        setPreparedExport(null);
        showError("No export-eligible leave requests match the current filters.");
        return;
      }
      if (!leaveExportRowsMatch(freshRows, prepared.rows)) {
        setPreparedExport({ contextKey: prepared.contextKey, rows: freshRows });
        showError(
          "Leave export eligibility changed. Review the updated record count and download again.",
        );
        return;
      }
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
      const lines = freshRows.map((row) =>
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
      setPreparedExport(null);
    } catch (err) {
      if (sequence === exportRequestSeq.current)
        showError(err instanceof Error ? err.message : "Could not verify Leave export access.");
    } finally {
      if (sequence === exportRequestSeq.current) setExportBusy(false);
    }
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
                onClick={() => void openCsvExport()}
                disabled={
                  exportBusy ||
                  !leaveExportActionAvailable(filteredExportEligibleRows, {
                    canExport,
                    loading: loadingRows,
                    rangeValid,
                  })
                }
              >
                <Download size={15} aria-hidden /> {exportBusy ? "Preparing CSV…" : "Export CSV"}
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
          <TrackerFilterDrawer
            activeCount={
              (period !== "any" ? 1 : 0) +
              (status !== "all" ? 1 : 0) +
              (leaveTypeId ? 1 : 0) +
              (departmentId ? 1 : 0)
            }
            onReset={() => {
              setTile(null);
              setPeriod("any");
              setCustom(defaultCustom);
              setStatus("all");
              setLeaveTypeId("");
              setDepartmentId("");
            }}
          >
            <TrackerFilterField label="Date range" wide>
              <div className="tracker-filter-dates">
                <label className="la-field att-range-field">
                  <span>From</span>
                  <input
                    type="date"
                    aria-label="From"
                    value={shownRange.from}
                    max={shownRange.to || undefined}
                    onChange={(event) =>
                      applyShownRange({ from: event.target.value, to: shownRange.to })
                    }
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
              </div>
            </TrackerFilterField>
            <TrackerFilterField label="Status">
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
            </TrackerFilterField>
            <TrackerFilterField label="Leave type">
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
            </TrackerFilterField>
            <TrackerFilterField label="Department">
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
            </TrackerFilterField>
          </TrackerFilterDrawer>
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

        {!rangeValid ? (
          <p className="muted la-empty">Choose a start date on or before the end date.</p>
        ) : loadingRows && !visibleRows ? (
          <LoadingMark label="Loading leave" />
        ) : filtered.length ? (
          <>
            <div
              className={`data-table-wrap lt-table-wrap${loadingRows ? " lt-refreshing" : ""}`}
              data-paginated-table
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
                        className={`is-sortable lt-col-${column}${column === "days" ? " lt-num" : ""}`}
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
                    const department = row.membership?.departmentName || "—";
                    const leaveType = row.leaveType?.name ?? "Leave";
                    const halfDay = halfNote(row);
                    const dates = (
                      <span className="lt-dates">
                        <span>{formatRange(row.startDate, row.endDate)}</span>
                        {halfDay ? <small>{halfDay}</small> : null}
                      </span>
                    );
                    const days = formatDays(row.dayCount);
                    const applied = formatDay(appliedOn(row));
                    const actionMode = leaveTrackerRowAction({
                      canApprove: row.canApprove === true,
                      status: row.status,
                    });
                    const openAction = () =>
                      actionMode === "review" ? reviewRow(row) : openRow(row);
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
                          <CompactTableDetails
                            items={[
                              { label: "Department", value: department },
                              { label: "Leave type", value: leaveType },
                              { label: "Dates", value: dates },
                              { label: "Days", value: days },
                              { label: "Applied", value: applied },
                            ]}
                          />
                        </td>
                        <td className="lt-col-department">{department}</td>
                        <td className="lt-col-leaveType">
                          <span className="lt-type">
                            <i style={{ background: colorFor(row.leaveTypeId) }} aria-hidden />
                            {leaveType} <FromEntityTag name={row.fromEntity} />
                          </span>
                        </td>
                        <td className="lt-col-dates">{dates}</td>
                        <td className="lt-num lt-col-days">
                          <span className="lt-day-count">{days}</span>
                        </td>
                        <td className="lt-col-status">
                          <span className={`la-status ${statusClass(row.status)}`}>
                            {statusLabel(row.status)}
                          </span>
                        </td>
                        <td className="muted lt-col-applied">{applied}</td>
                        <td className="lt-actions-col">
                          <button
                            type="button"
                            className="text-btn lt-action-link"
                            aria-label={`${actionMode === "review" ? "Review" : "View"} leave for ${personName(row)}`}
                            onClick={(event) => {
                              event.stopPropagation();
                              openAction();
                            }}
                          >
                            {actionMode === "review" ? "Review" : "View"}
                          </button>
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
                pageSize={PAGE_SIZE}
                totalItems={filtered.length}
                totalPages={pageCount}
                onPageChange={setPage}
                itemLabel="requests"
                detail={
                  visibleRows && visibleRows.length >= LIST_LIMIT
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
      </section>

      {enabled && selected ? (
        <LeaveRequestModal
          request={selected.row}
          mode={selected.mode}
          today={today}
          canApprove={selected.row.canApprove === true}
          canRecord={canRecordLeaveInRequestModal(canRecord, selected.row.status)}
          confirmingApproval={approving?.id === selected.row.id}
          colorFor={colorFor}
          onApprove={() => setApproving(selected.row)}
          onDecided={() => {
            closeDrawer();
            refresh();
          }}
          onClose={closeDrawer}
        />
      ) : null}

      <LeaveDecisionDialog
        open={enabled && Boolean(approving)}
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
      <CsvExportDialog
        open={
          enabled &&
          canExport &&
          csvOpen &&
          preparedExport?.contextKey === exportContextKey &&
          Boolean(preparedExport.rows.length)
        }
        defaultName={range ? `leave-${range.from}-to-${range.to}.csv` : "leave-all.csv"}
        description={
          preparedExport ? `Exporting ${preparedExport.rows.length} eligible requests.` : undefined
        }
        busy={exportBusy}
        onClose={() => {
          setCsvOpen(false);
          setPreparedExport(null);
        }}
        onDownload={(fileName) => void exportCsv(fileName)}
      />
    </div>
  );
}
