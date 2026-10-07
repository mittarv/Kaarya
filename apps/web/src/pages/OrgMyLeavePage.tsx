import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowUpDown,
  Calendar,
  CalendarOff,
  FileText,
  Info,
  Layers,
  Palmtree,
  Plus,
  RefreshCw,
  Search,
  Star,
  X,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { readUser } from "../lib/auth";
import {
  adjustmentLabel,
  canWithdrawOwnLeave,
  localTodayIso,
  withdrawDialogCopy,
} from "../lib/leave";
import type { LeaveBalance, LeaveRequest, LeaveType } from "../lib/types";
import ConfirmDialog from "../ui/ConfirmDialog";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select from "../ui/Select";

type RequestForm = {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  halfDay: "" | "am" | "pm";
  reason: string;
};

type LeaveRequestWithTimestamps = LeaveRequest & {
  approvedAt?: string | null;
  approvedByMembershipId?: string | null;
  cancelledAt?: string | null;
  cancelledByMembershipId?: string | null;
  cancelReason?: string | null;
  updatedAt?: string | null;
};

type SelfProfileLite = {
  firstName?: string;
  lastName?: string;
  email?: string;
  employeeNumber?: string | null;
  department?: { name: string } | null;
  designation?: { name: string } | null;
  reportsTo?: { name: string } | null;
};

const emptyForm = (): RequestForm => ({
  leaveTypeId: "",
  startDate: "",
  endDate: "",
  halfDay: "",
  reason: "",
});

const formatShort = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const clean = iso.includes("T") ? iso.slice(0, 10) : iso;
  const d = new Date(`${clean}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

const formatTableDates = (startIso: string, endIso: string) => {
  const s = formatShort(startIso);
  if (!endIso || endIso === startIso) return s;
  const e = formatShort(endIso);
  return `${s} – ${e}`;
};

const formatDateTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const dateStr = d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
  const timeStr = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${dateStr}, ${timeStr}`;
};

const getDaysBetween = (startIso: string, endIso: string) => {
  const dates: Date[] = [];
  if (!startIso) return dates;
  const cleanStart = startIso.includes("T") ? startIso.slice(0, 10) : startIso;
  const cleanEnd = (endIso || startIso).includes("T")
    ? (endIso || startIso).slice(0, 10)
    : endIso || startIso;
  const curr = new Date(`${cleanStart}T00:00:00`);
  const end = new Date(`${cleanEnd}T00:00:00`);
  if (Number.isNaN(curr.getTime()) || Number.isNaN(end.getTime())) return dates;
  let currentMillis = curr.getTime();
  const endMillis = end.getTime();
  while (currentMillis <= endMillis && dates.length < 31) {
    dates.push(new Date(currentMillis));
    currentMillis += 24 * 60 * 60 * 1000;
  }
  return dates;
};

const getRequestId = (row: { id: string; createdAt: string }) => {
  const year = row.createdAt ? new Date(row.createdAt).getFullYear() : new Date().getFullYear();
  const suffix = row.id.slice(-4).toUpperCase();
  return `LV-${year}-${suffix}`;
};

const statusClass = (status: string) => {
  if (status === "approved") return "is-approved";
  if (status === "pending") return "is-pending";
  if (status === "rejected") return "is-rejected";
  if (status === "cancelled") return "is-cancelled";
  return "is-muted";
};

const ringPercent = (used: string | undefined, allotted: number | null | undefined) => {
  const u = Number.parseFloat(used || "0");
  const a = allotted && allotted > 0 ? allotted : 0;
  if (!a) return 0;
  return Math.min(100, Math.round((u / a) * 100));
};

const formatDays = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined || value === "") return "0.00";
  const num = typeof value === "number" ? value : Number.parseFloat(String(value));
  if (Number.isNaN(num)) return "0.00";
  return num.toFixed(2);
};

export default function OrgMyLeavePage({
  permissions,
  onOpenAttendance,
  initialApplyOpen,
  onClearInitialApply,
  isEmployed = true,
  embedded = false,
  focus = "all",
}: {
  permissions: string[];
  onOpenAttendance?: () => void;
  initialApplyOpen?: boolean;
  onClearInitialApply?: () => void;
  isEmployed?: boolean;
  embedded?: boolean;
  focus?: "all" | "requests" | "balance";
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canCreate = Boolean(isEmployed);
  const canViewTeam = permissions.includes("leave.view");
  const [loading, setLoading] = useState(true);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequestWithTimestamps[]>([]);
  const [teamRequests, setTeamRequests] = useState<LeaveRequest[]>([]);
  const [_totalUnfilteredCount, setTotalUnfilteredCount] = useState(0);
  const [profile, setProfile] = useState<SelfProfileLite | null>(null);

  const currentYearNum = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState(() => String(currentYearNum));
  const [filters, setFilters] = useState({
    status: "",
    leaveTypeId: "",
    from: `${currentYearNum}-01-01`,
    to: `${currentYearNum}-12-31`,
  });

  const [sortField, setSortField] = useState<
    "dates" | "duration" | "reason" | "status" | "appliedOn" | ""
  >("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const perPage = 5;

  const [calMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reasonMissing, setReasonMissing] = useState(false);
  const [viewingRequest, setViewingRequest] = useState<LeaveRequestWithTimestamps | null>(null);

  useEffect(() => {
    if (initialApplyOpen) {
      setDrawerOpen(true);
      onClearInitialApply?.();
    }
  }, [initialApplyOpen, onClearInitialApply]);

  const [form, setForm] = useState<RequestForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [teamQuery, setTeamQuery] = useState("");

  const loadCore = useCallback(async () => {
    const historyParams = new URLSearchParams({ mine: "true" });
    if (filters.status) historyParams.set("status", filters.status);
    if (filters.leaveTypeId) historyParams.set("leaveTypeId", filters.leaveTypeId);
    if (filters.from) historyParams.set("from", filters.from);
    if (filters.to) historyParams.set("to", filters.to);

    const [balBody, typesBody, reqBody, profBody, allReqBody] = await Promise.all([
      api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances").catch(() => ({
        success: true as const,
        data: [] as LeaveBalance[],
      })),
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types").catch(() => ({
        success: true as const,
        data: [] as LeaveType[],
      })),
      api<{ success: true; data: LeaveRequestWithTimestamps[] }>(
        `/api/org/leave/requests?${historyParams}`,
      ).catch(() => ({
        success: true as const,
        data: [] as LeaveRequestWithTimestamps[],
      })),
      api<{ success: true; data: SelfProfileLite }>("/api/org/me/profile").catch(() => null),
      api<{ success: true; data: LeaveRequest[] }>("/api/org/leave/requests?mine=true").catch(
        () => ({
          success: true as const,
          data: [],
        }),
      ),
    ]);

    setBalances(balBody.data.filter((row) => row.status !== "inactive"));
    setLeaveTypes(
      typesBody.data.filter((row) => !row.status || row.status.toLowerCase() === "active"),
    );
    setRequests(reqBody.data);
    setTotalUnfilteredCount(allReqBody.data.length);
    if (profBody?.data) {
      setProfile(profBody.data);
    }
  }, [filters]);

  const loadTeamMonth = useCallback(async () => {
    if (!canViewTeam) {
      setTeamRequests([]);
      return;
    }
    const monthStart = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-01`;
    const monthEnd = new Date(Date.UTC(calMonth.year, calMonth.month + 1, 0))
      .toISOString()
      .slice(0, 10);
    const teamBody = await api<{ success: true; data: LeaveRequest[] }>(
      `/api/org/leave/requests?from=${monthStart}&to=${monthEnd}&status=approved`,
    ).catch(() => ({ success: true as const, data: [] as LeaveRequest[] }));
    setTeamRequests(teamBody.data.filter((row) => row.membershipId));
  }, [canViewTeam, calMonth.month, calMonth.year]);

  useEffect(() => {
    setLoading(true);
    void loadCore()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load leave."))
      .finally(() => setLoading(false));
  }, [loadCore, showError]);

  useEffect(() => {
    void loadTeamMonth().catch((err) =>
      showError(err instanceof Error ? err.message : "Could not load team leave."),
    );
  }, [loadTeamMonth, showError]);

  const refresh = useCallback(async () => {
    await Promise.all([loadCore(), loadTeamMonth()]);
  }, [loadCore, loadTeamMonth]);

  const handleSort = (field: "dates" | "duration" | "reason" | "status" | "appliedOn") => {
    if (sortField === field) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir("asc");
    }
    setPage(1);
  };

  const sortedRequests = useMemo(() => {
    if (!sortField) return requests;
    return requests.toSorted((a, b) => {
      let cmp = 0;
      if (sortField === "dates") {
        cmp = a.startDate.localeCompare(b.startDate);
      } else if (sortField === "duration") {
        cmp = Number.parseFloat(a.dayCount || "0") - Number.parseFloat(b.dayCount || "0");
      } else if (sortField === "reason") {
        cmp = (a.reason || "").localeCompare(b.reason || "");
      } else if (sortField === "status") {
        cmp = a.status.localeCompare(b.status);
      } else if (sortField === "appliedOn") {
        cmp = a.createdAt.localeCompare(b.createdAt);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [requests, sortField, sortDir]);

  const totalRequestsCount = sortedRequests.length;
  const totalPages = Math.max(1, Math.ceil(totalRequestsCount / perPage));
  const paginatedRequests = useMemo(() => {
    const start = (page - 1) * perPage;
    return sortedRequests.slice(start, start + perPage);
  }, [sortedRequests, page, perPage]);

  const totalAvailableDays = useMemo(() => {
    let sum = 0;
    for (const b of balances) {
      const avail = Number.parseFloat(b.available ?? b.balance ?? "0");
      if (Number.isFinite(avail)) sum += avail;
    }
    return Math.round(sum);
  }, [balances]);

  const filteredTeam = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    if (!q) return teamRequests.slice(0, 10);
    return teamRequests
      .filter((row) => (row.membership?.name || "").toLowerCase().includes(q))
      .slice(0, 10);
  }, [teamQuery, teamRequests]);

  const leaveTypeOptions = useMemo(() => {
    const list =
      leaveTypes.length > 0
        ? leaveTypes.map((t) => ({ value: t.id, label: t.name }))
        : balances.map((b) => ({ value: b.leaveTypeId, label: b.leaveTypeName }));
    return [{ value: "", label: "Select Leave Type" }, ...list];
  }, [leaveTypes, balances]);

  const selectedType =
    leaveTypes.find((t) => t.id === form.leaveTypeId) ??
    (balances.find((b) => b.leaveTypeId === form.leaveTypeId)
      ? {
          id: form.leaveTypeId,
          name: balances.find((b) => b.leaveTypeId === form.leaveTypeId)!.leaveTypeName,
          code: balances.find((b) => b.leaveTypeId === form.leaveTypeId)!.leaveTypeCode,
          paid: balances.find((b) => b.leaveTypeId === form.leaveTypeId)!.paid ?? true,
          annualAllowance:
            balances.find((b) => b.leaveTypeId === form.leaveTypeId)!.annualAllowance ?? 0,
          minNoticeDays:
            balances.find((b) => b.leaveTypeId === form.leaveTypeId)!.minNoticeDays ?? 0,
          carryForward: false,
          maxCarryForward: null,
          negativeBalanceAllowed: false,
          halfDayAllowed: true,
          accrualFrequency: null,
          effectiveOn: null,
          status: "active",
        }
      : undefined);
  const selectedBalance = balances.find((b) => b.leaveTypeId === form.leaveTypeId);
  const minNoticeDays = selectedType?.minNoticeDays ?? selectedBalance?.minNoticeDays ?? 0;

  const currentNoticeGap = useMemo(() => {
    if (!form.startDate) return null;
    const todayStr = localTodayIso();
    const startMs = Date.parse(`${form.startDate}T00:00:00Z`);
    const todayMs = Date.parse(`${todayStr}T00:00:00Z`);
    const msPerDay = 24 * 60 * 60 * 1000;
    return Math.round((startMs - todayMs) / msPerDay);
  }, [form.startDate]);

  const isNoticeViolated = Boolean(
    minNoticeDays > 0 && currentNoticeGap !== null && currentNoticeGap < minNoticeDays,
  );

  const noticeViolationMessage = isNoticeViolated
    ? `You must apply at least ${minNoticeDays} days before the leave start date. Current gap: ${Math.max(0, currentNoticeGap!)} days.`
    : null;

  const openApply = () => {
    setForm(emptyForm());
    setReasonMissing(false);
    setDrawerOpen(true);
  };

  const submitRequest = async () => {
    if (!form.leaveTypeId || !form.startDate || !form.endDate) {
      showError("Leave type and dates are required.");
      return;
    }
    if (form.startDate < localTodayIso()) {
      showError("Leave can only be requested for today or a future date.");
      return;
    }
    if (!form.reason.trim()) {
      setReasonMissing(true);
      showError("Reason is required.");
      return;
    }
    if (isNoticeViolated) {
      showError(
        noticeViolationMessage || "You do not meet the minimum advance notice requirement.",
      );
      return;
    }
    setSaving(true);
    try {
      const sameDay = form.startDate === form.endDate;
      await api("/api/org/leave/requests", {
        method: "POST",
        body: JSON.stringify({
          leaveTypeId: form.leaveTypeId,
          startDate: form.startDate,
          endDate: form.endDate,
          startHalfDay: sameDay && form.halfDay ? form.halfDay : null,
          endHalfDay: sameDay && form.halfDay ? form.halfDay : null,
          reason: form.reason.trim() || null,
        }),
      });
      showSuccess("Leave request submitted.");
      setDrawerOpen(false);
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit leave.");
    } finally {
      setSaving(false);
    }
  };

  const cancelTarget = pendingCancelId
    ? (requests.find((row) => row.id === pendingCancelId) ??
      (viewingRequest?.id === pendingCancelId ? viewingRequest : null))
    : null;
  const cancelCopy = cancelTarget ? withdrawDialogCopy(cancelTarget) : null;

  const cancel = async () => {
    if (!pendingCancelId || cancelling) return;
    const id = pendingCancelId;
    setCancelling(true);
    try {
      await api(`/api/org/leave/requests/${id}/cancel`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess(cancelCopy?.success ?? "Leave withdrawn.");
      setPendingCancelId(null);
      if (viewingRequest?.id === id) {
        setViewingRequest(null);
      }
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel leave.");
    } finally {
      setCancelling(false);
    }
  };

  if (loading) {
    return <LoadingMark label="Loading leave" />;
  }

  const showBalances = focus !== "requests";
  const showRequests = focus !== "balance";
  const showExtras = focus === "all";

  const currentUser = readUser();
  const employeeFullName =
    [profile?.firstName || currentUser?.firstName, profile?.lastName || currentUser?.lastName]
      .filter(Boolean)
      .join(" ") ||
    currentUser?.email ||
    "Employee";

  return (
    <div className={`la-page${embedded ? " is-embedded" : ""}`}>
      {embedded ? null : (
        <header className="la-page-head">
          <div>
            <h1>Leave</h1>
            <p className="lede">Plan time off and keep track of your balance.</p>
          </div>
          <div className="la-page-head-actions">
            {showExtras ? (
              <div className="la-segment" role="tablist" aria-label="Attendance or Leave">
                <button
                  type="button"
                  className="la-segment-btn"
                  role="tab"
                  aria-selected={false}
                  onClick={() => onOpenAttendance?.()}
                  disabled={!onOpenAttendance}
                >
                  Attendance
                </button>
                <button type="button" className="la-segment-btn is-active" role="tab" aria-selected>
                  Leave
                </button>
              </div>
            ) : null}
            {canCreate && showRequests ? (
              <button type="button" className="la-btn-primary" onClick={openApply}>
                <Plus size={16} strokeWidth={2.4} aria-hidden />
                <span>Apply for a leave</span>
              </button>
            ) : null}
          </div>
        </header>
      )}

      {/* Row of 4 Leave Balance Cards (Figma Image 4) */}
      {showBalances ? (
        <section className="la-balance-four-grid">
          {balances.slice(0, 3).map((row, index) => {
            const totalAllotted = Number.parseFloat(
              row.entitlement ??
                (row.annualAllowance !== null && row.annualAllowance !== undefined
                  ? String(row.annualAllowance)
                  : row.balance || "0"),
            );
            const pct = ringPercent(row.used || "0", totalAllotted);
            const adjusted = adjustmentLabel(row);

            const stripeClass =
              index === 0
                ? "stripe-blue"
                : index === 1
                  ? "stripe-orange"
                  : index === 2
                    ? "stripe-purple"
                    : "stripe-green";

            const IconComp =
              index === 0 ? Calendar : index === 1 ? Activity : index === 2 ? Star : Zap;

            return (
              <article key={row.leaveTypeId} className={`la-card-stripe ${stripeClass}`}>
                <div className="la-stripe-top">
                  <div className="la-stripe-title-row">
                    <IconComp size={16} />
                    <span className="la-stripe-title">{row.leaveTypeName}</span>
                    {adjusted ? <span className="la-adjusted-tag">({adjusted})</span> : null}
                  </div>
                  <div className="la-stripe-circle-gauge">
                    <span>{pct}%</span>
                  </div>
                </div>
                <div className="la-stripe-body">
                  <p className="la-stripe-avail">
                    <strong>{formatDays(row.available ?? row.balance ?? "0")}</strong> days
                    available
                  </p>
                  <p className="la-stripe-pending">Pending {formatDays(row.pending ?? "0")}</p>
                </div>
              </article>
            );
          })}

          {/* 4th Card: Total Available */}
          <article className="la-total-card">
            <span className="la-total-label">Total Available</span>
            <p className="la-total-value">
              <strong>{totalAvailableDays}</strong> days
            </p>
          </article>
        </section>
      ) : null}

      {/* Middle Row: Leave History (Left 65%) + Leave Policy (Right 35%) */}
      {showRequests ? (
        <section className="la-middle-row">
          {/* Left: Leave History Card */}
          <div className="att-history-card">
            <div className="att-history-header-row">
              <h3>Leave history</h3>
              <div className="att-filters-group">
                <select
                  className="att-filter-dropdown"
                  value={selectedYear}
                  onChange={(e) => {
                    const y = e.target.value;
                    setSelectedYear(y);
                    setFilters((c) => ({
                      ...c,
                      from: `${y}-01-01`,
                      to: `${y}-12-31`,
                    }));
                    setPage(1);
                  }}
                  aria-label="Year"
                >
                  <option value={String(currentYearNum)}>{currentYearNum}</option>
                  <option value={String(currentYearNum - 1)}>{currentYearNum - 1}</option>
                  <option value={String(currentYearNum + 1)}>{currentYearNum + 1}</option>
                </select>

                <select
                  className="att-filter-dropdown"
                  value={filters.leaveTypeId}
                  onChange={(e) => {
                    setFilters((c) => ({ ...c, leaveTypeId: e.target.value }));
                    setPage(1);
                  }}
                  aria-label="Leave Type"
                >
                  <option value="">All leave types</option>
                  {leaveTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>

                <select
                  className="att-filter-dropdown"
                  value={filters.status}
                  onChange={(e) => {
                    setFilters((c) => ({ ...c, status: e.target.value }));
                    setPage(1);
                  }}
                  aria-label="Status"
                >
                  <option value="">All statuses</option>
                  <option value="approved">Approved</option>
                  <option value="pending">Pending</option>
                  <option value="rejected">Rejected</option>
                  <option value="cancelled">Cancelled</option>
                </select>

                <span
                  style={{
                    fontSize: "0.78rem",
                    color: "#64748b",
                    padding: "0.35rem 0.65rem",
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: "0.45rem",
                    whiteSpace: "nowrap",
                  }}
                >
                  {`01-01-${selectedYear} to 31-12-${selectedYear}`}
                </span>
              </div>
            </div>

            {totalRequestsCount > 0 ? (
              <div className="att-table-container">
                <table className="att-custom-table">
                  <thead>
                    <tr>
                      <th>Leave type</th>
                      <th style={{ cursor: "pointer" }} onClick={() => handleSort("dates")}>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                          Dates <ArrowUpDown size={12} />
                        </span>
                      </th>
                      <th>Duration</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedRequests.map((row) => {
                      const canWithdraw = canWithdrawOwnLeave(row);
                      const daysVal = Number.parseFloat(row.dayCount || "0");
                      const isApproved = row.status === "approved";
                      const isPending = row.status === "pending";
                      const isRejected = row.status === "rejected";

                      return (
                        <tr key={row.id}>
                          <td className="att-td-date">{row.leaveType?.name ?? row.leaveTypeId}</td>
                          <td>{formatTableDates(row.startDate, row.endDate)}</td>
                          <td>
                            {daysVal.toFixed(2)} day{daysVal === 1 ? "" : "s"}
                          </td>
                          <td style={{ color: "#64748b" }}>{row.reason?.trim() || "—"}</td>
                          <td>
                            <span
                              className={`att-badge-pill ${
                                isApproved
                                  ? "is-approved"
                                  : isPending
                                    ? "is-pending"
                                    : isRejected
                                      ? "is-absent"
                                      : "is-leave"
                              }`}
                            >
                              {row.status.charAt(0).toUpperCase() + row.status.slice(1)}
                            </span>
                          </td>
                          <td>
                            {canWithdraw ? (
                              <button
                                type="button"
                                className="la-btn-withdraw-outline"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setPendingCancelId(row.id);
                                }}
                              >
                                Withdraw
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="text-btn"
                                style={{ fontSize: "0.8rem" }}
                                onClick={() => setViewingRequest(row)}
                              >
                                View
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="la-empty-panel">
                <CalendarOff size={32} style={{ color: "#94a3b8" }} />
                <h3>No leave requests found</h3>
                <p>No leave requests match the selected filters for this year.</p>
              </div>
            )}

            {/* Pagination */}
            {totalPages > 1 ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingTop: "0.75rem",
                  borderTop: "1px solid #f1f5f9",
                  fontSize: "0.8rem",
                  color: "#64748b",
                }}
              >
                <span>
                  Showing {(page - 1) * perPage + 1}–{Math.min(page * perPage, totalRequestsCount)}{" "}
                  of {totalRequestsCount}
                </span>
                <div style={{ display: "flex", gap: "0.35rem" }}>
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    ›
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Right: Leave Policy Card (Figma Image 4) */}
          <div className="la-policy-card">
            <div className="la-policy-head">
              <div className="la-policy-icon-square">
                <FileText size={18} />
              </div>
              <div className="la-policy-head-text">
                <h3>Leave policy</h3>
                <p>View active leave types and rules</p>
              </div>
            </div>

            <div className="la-policy-list">
              <div className="la-policy-row">
                <div className="la-policy-item-left">
                  <div className="la-policy-item-icon is-green">
                    <Layers size={16} />
                  </div>
                  <div className="la-policy-item-info">
                    <span className="la-policy-item-title">Leave types</span>
                    <span className="la-policy-item-desc">Number of active leave types</span>
                  </div>
                </div>
                <span className="la-policy-badge is-green">{leaveTypes.length} active</span>
              </div>

              <div className="la-policy-row">
                <div className="la-policy-item-left">
                  <div className="la-policy-item-icon is-orange">
                    <RefreshCw size={16} />
                  </div>
                  <div className="la-policy-item-info">
                    <span className="la-policy-item-title">Carry forward</span>
                    <span className="la-policy-item-desc">Balance carry-forward</span>
                  </div>
                </div>
                <span className="la-policy-badge is-orange">
                  {leaveTypes.some((t) => t.carryForward) ? "Enabled" : "Not enabled"}
                </span>
              </div>
            </div>

            <div className="la-policy-notice">
              <Info size={15} />
              <span>Balances and rules come from your entity leave types.</span>
            </div>
          </div>
        </section>
      ) : null}

      {/* Bottom Row: Team Leave Calendar (50%) + Upcoming Holidays (50%) */}
      {showExtras ? (
        <section className="la-bottom-split-row">
          {/* Left: Team leave calendar */}
          <div className="att-card-box">
            <div style={{ margin: "0 0 1rem" }}>
              <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700, color: "#0f172a" }}>
                Team leave calendar
              </h3>
            </div>

            <div className="la-team-search-box">
              <Search size={15} className="la-team-search-icon" />
              <input
                className="la-team-search-input"
                value={teamQuery}
                onChange={(e) => setTeamQuery(e.target.value)}
                placeholder="Search team members…"
                aria-label="Search team members"
              />
            </div>

            {filteredTeam.length ? (
              <div className="la-team-members-list">
                {filteredTeam.map((row) => {
                  const today = localTodayIso();
                  const isOngoing =
                    row.startDate <= today && (!row.endDate || row.endDate >= today);
                  const name = row.membership?.name || "Teammate";
                  const initials = name
                    .split(" ")
                    .map((w) => w[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase();

                  return (
                    <div key={row.id} className="la-team-member-item">
                      <div className="la-team-member-left">
                        <div className="la-team-avatar-dark">{initials}</div>
                        <div className="la-team-member-info">
                          <span className="la-team-member-name">{name}</span>
                          <span className="la-team-member-sub">
                            {formatShort(row.startDate)} • {row.leaveType?.name ?? "Leave"}
                          </span>
                        </div>
                      </div>
                      <span className={`att-badge-pill ${isOngoing ? "is-absent" : "is-leave"}`}>
                        {isOngoing ? "On Leave" : "Upcoming"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p style={{ margin: "1rem 0", color: "#64748b", fontSize: "0.85rem" }}>
                No approved team leave this month in your scope.
              </p>
            )}
          </div>

          {/* Right: Comp-Off (dev) */}
          <div className="att-card-box">
            <div style={{ margin: "0 0 0.85rem" }}>
              <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 700, color: "#0f172a" }}>
                Comp-Off
              </h3>
            </div>
            <p
              style={{
                margin: "0 0 0.5rem",
                fontSize: "0.95rem",
                color: "#1e293b",
                fontWeight: 500,
              }}
            >
              Credits appear after HR verifies holiday work or overtime.
            </p>
            <p style={{ margin: 0, fontSize: "0.85rem", color: "#64748b", lineHeight: 1.5 }}>
              Use Apply Leave with a Comp-Off leave type when your entity has one configured.
            </p>
          </div>
        </section>
      ) : null}

      {/* Modal 1: Apply for a leave (Figma Image 5) */}
      {drawerOpen ? (
        <div className="att-modal-overlay" role="presentation">
          <form
            className="att-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="apply-leave-title"
            onSubmit={(e) => {
              e.preventDefault();
              void submitRequest();
            }}
          >
            <div className="att-modal-header">
              <div>
                <h3 id="apply-leave-title">Apply for a leave</h3>
              </div>
              <button
                type="button"
                className="att-modal-close-btn"
                aria-label="Close"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="att-form-grid">
              <div className="att-form-field">
                <label className="att-form-label" htmlFor="apply-leave-type">
                  Leave type <span className="req">*</span>
                </label>
                <Select
                  id="apply-leave-type"
                  value={form.leaveTypeId}
                  placeholder={
                    loading && leaveTypeOptions.length <= 1
                      ? "Loading leave types…"
                      : "Select Leave Type"
                  }
                  onChange={(val) => setForm((c) => ({ ...c, leaveTypeId: val }))}
                  options={leaveTypeOptions}
                  disabled={loading && leaveTypeOptions.length <= 1}
                />
                <span className="att-form-help">
                  Choose the type of leave you want to apply for.
                </span>
              </div>

              <div className="att-two-col">
                <div className="att-form-field">
                  <label className="att-form-label" htmlFor="apply-start-date">
                    Start date <span className="req">*</span>
                  </label>
                  <input
                    id="apply-start-date"
                    type="date"
                    className="att-text-input"
                    value={form.startDate}
                    min={localTodayIso()}
                    onChange={(e) =>
                      setForm((c) => ({
                        ...c,
                        startDate: e.target.value,
                        endDate:
                          !c.endDate || c.endDate < e.target.value ? e.target.value : c.endDate,
                      }))
                    }
                    required
                  />
                </div>

                <div className="att-form-field">
                  <label className="att-form-label" htmlFor="apply-end-date">
                    End date <span className="req">*</span>
                  </label>
                  <input
                    id="apply-end-date"
                    type="date"
                    className="att-text-input"
                    value={form.endDate}
                    min={form.startDate || localTodayIso()}
                    onChange={(e) => setForm((c) => ({ ...c, endDate: e.target.value }))}
                    required
                  />
                </div>
              </div>

              {/* Duration: 3 radio cards (Figma Image 5) */}
              <div className="att-form-field">
                <span className="att-form-label">
                  Duration <span className="req">*</span>
                </span>
                <div className="la-duration-radio-group">
                  <button
                    type="button"
                    className={`la-duration-radio-card${form.halfDay === "" ? " is-checked" : ""}`}
                    onClick={() => setForm((c) => ({ ...c, halfDay: "" }))}
                  >
                    <span className="la-radio-circle">
                      {form.halfDay === "" ? <span className="la-radio-circle-dot" /> : null}
                    </span>
                    <span>Full day</span>
                  </button>
                  {selectedType?.halfDayAllowed !== false ? (
                    <>
                      <button
                        type="button"
                        className={`la-duration-radio-card${form.halfDay === "am" ? " is-checked" : ""}`}
                        onClick={() => setForm((c) => ({ ...c, halfDay: "am" }))}
                      >
                        <span className="la-radio-circle">
                          {form.halfDay === "am" ? <span className="la-radio-circle-dot" /> : null}
                        </span>
                        <span>Half day (AM)</span>
                      </button>
                      <button
                        type="button"
                        className={`la-duration-radio-card${form.halfDay === "pm" ? " is-checked" : ""}`}
                        onClick={() => setForm((c) => ({ ...c, halfDay: "pm" }))}
                      >
                        <span className="la-radio-circle">
                          {form.halfDay === "pm" ? <span className="la-radio-circle-dot" /> : null}
                        </span>
                        <span>Half day (PM)</span>
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="att-form-field">
                <div className="att-field-label-row">
                  <label className="att-form-label" htmlFor="apply-reason">
                    Reason <span className="req">*</span>
                  </label>
                  <span className="att-form-counter">{form.reason.length}/300</span>
                </div>
                <textarea
                  id="apply-reason"
                  rows={4}
                  maxLength={300}
                  className="att-textarea"
                  value={form.reason}
                  onChange={(e) => {
                    setReasonMissing(false);
                    setForm((c) => ({ ...c, reason: e.target.value }));
                  }}
                  placeholder="Add a reason for your leave"
                  aria-invalid={reasonMissing}
                  aria-describedby={reasonMissing ? "apply-reason-error" : undefined}
                />
                {reasonMissing ? (
                  <span id="apply-reason-error" className="la-field-error" role="alert">
                    Reason is required.
                  </span>
                ) : null}
              </div>

              {isNoticeViolated ? (
                <div
                  className="att-info-notice-box"
                  style={{ borderColor: "#fca5a5", background: "#fef2f2" }}
                >
                  <Info size={16} style={{ color: "#dc2626" }} />
                  <p style={{ color: "#b91c1c" }}>{noticeViolationMessage}</p>
                </div>
              ) : null}
            </div>

            <div className="att-modal-actions">
              <button
                type="button"
                className="att-modal-cancel"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="att-modal-submit"
                disabled={saving || isNoticeViolated}
              >
                {saving ? "Submitting…" : "Submit for Approval"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Modal 2: Leave Request Details */}
      {viewingRequest ? (
        <div className="att-modal-overlay" role="presentation">
          <div
            className="att-modal-card la-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="details-leave-title"
          >
            <div className="att-modal-header">
              <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
                <div className="la-details-icon-box">
                  <Palmtree size={22} />
                </div>
                <div>
                  <h3 id="details-leave-title">
                    {viewingRequest.leaveType?.name ?? "Leave Request"}
                  </h3>
                  <span className="la-details-req-id">{getRequestId(viewingRequest)}</span>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                <span className={`att-badge-pill ${statusClass(viewingRequest.status)}`}>
                  {viewingRequest.status}
                </span>
                <button
                  type="button"
                  className="att-modal-close-btn"
                  aria-label="Close"
                  onClick={() => setViewingRequest(null)}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* Employee & Request Info Grid */}
            <div className="la-details-grid">
              <div className="la-details-cell">
                <dt>EMPLOYEE</dt>
                <dd>
                  <PersonAvatar
                    firstName={profile?.firstName || currentUser?.firstName}
                    lastName={profile?.lastName || currentUser?.lastName}
                    email={profile?.email || currentUser?.email}
                    size="sm"
                  />
                  <span>{employeeFullName}</span>
                </dd>
              </div>
              <div className="la-details-cell">
                <dt>DEPARTMENT</dt>
                <dd>{profile?.department?.name || "—"}</dd>
              </div>
              <div className="la-details-cell">
                <dt>JOB TITLE</dt>
                <dd>{profile?.designation?.name || "—"}</dd>
              </div>

              <div className="la-details-cell">
                <dt>LEAVE TYPE</dt>
                <dd>{viewingRequest.leaveType?.name ?? "Leave"}</dd>
              </div>
              <div className="la-details-cell">
                <dt>DURATION</dt>
                <dd>
                  {Number.parseFloat(viewingRequest.dayCount || "0")} day
                  {Number.parseFloat(viewingRequest.dayCount || "0") === 1 ? "" : "s"}
                </dd>
              </div>
              <div className="la-details-cell">
                <dt>DATES</dt>
                <dd>{formatTableDates(viewingRequest.startDate, viewingRequest.endDate)}</dd>
              </div>

              <div className="la-details-cell">
                <dt>APPLIED ON</dt>
                <dd>{formatShort(viewingRequest.createdAt)}</dd>
              </div>
              <div className="la-details-cell">
                <dt>REPORTING TO</dt>
                <dd>{profile?.reportsTo?.name || "—"}</dd>
              </div>
              <div className="la-details-cell">
                <dt>REASON</dt>
                <dd>{viewingRequest.reason?.trim() || "—"}</dd>
              </div>
            </div>

            {/* Leave dates individual cards */}
            <div className="la-details-section">
              <h4 style={{ margin: "0 0 0.5rem", fontSize: "0.9rem", color: "#0f172a" }}>
                Leave dates
              </h4>
              <div className="la-day-cards">
                {getDaysBetween(viewingRequest.startDate, viewingRequest.endDate).map((d, i) => (
                  <div key={i} className="la-day-card">
                    <span className="la-day-card-num">{d.getDate()}</span>
                    <div>
                      <span className="la-day-card-dow">
                        {d.toLocaleDateString("en-US", { weekday: "short" })}
                      </span>
                      <span className="la-day-card-month">
                        {d.toLocaleDateString("en-US", { month: "short", year: "numeric" })}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Reason for leave */}
            <div className="la-details-section">
              <h4 style={{ margin: "0 0 0.5rem", fontSize: "0.9rem", color: "#0f172a" }}>
                Reason for leave
              </h4>
              <div className="la-reason-box">
                {viewingRequest.reason?.trim() || "No reason provided."}
              </div>
            </div>

            {/* Request timeline */}
            <div className="la-details-section">
              <h4 style={{ margin: "0 0 0.5rem", fontSize: "0.9rem", color: "#0f172a" }}>
                Request timeline
              </h4>
              <div className="la-timeline">
                {viewingRequest.status === "approved" ? (
                  <div className="la-timeline-item">
                    <span className="la-timeline-line" />
                    <span className="la-timeline-dot is-green" />
                    <div className="la-timeline-content">
                      <div className="la-timeline-title-row">
                        <strong className="la-timeline-title">Approved</strong>
                        <span className="la-timeline-time">
                          {formatDateTime(viewingRequest.approvedAt || viewingRequest.updatedAt)}
                        </span>
                      </div>
                      <span className="la-timeline-sub">
                        {viewingRequest.decisionNote
                          ? viewingRequest.decisionNote
                          : profile?.reportsTo?.name
                            ? `Approved by ${profile.reportsTo.name}`
                            : "Approved"}
                      </span>
                    </div>
                  </div>
                ) : viewingRequest.status === "rejected" ? (
                  <div className="la-timeline-item">
                    <span className="la-timeline-line" />
                    <span className="la-timeline-dot is-red" />
                    <div className="la-timeline-content">
                      <div className="la-timeline-title-row">
                        <strong className="la-timeline-title">Rejected</strong>
                        <span className="la-timeline-time">
                          {formatDateTime(viewingRequest.updatedAt)}
                        </span>
                      </div>
                      <span className="la-timeline-sub">
                        {viewingRequest.decisionNote
                          ? viewingRequest.decisionNote
                          : profile?.reportsTo?.name
                            ? `Rejected by ${profile.reportsTo.name}`
                            : "Rejected"}
                      </span>
                    </div>
                  </div>
                ) : viewingRequest.status === "cancelled" ? (
                  <div className="la-timeline-item">
                    <span className="la-timeline-line" />
                    <span className="la-timeline-dot is-gray" />
                    <div className="la-timeline-content">
                      <div className="la-timeline-title-row">
                        <strong className="la-timeline-title">Withdrawn</strong>
                        <span className="la-timeline-time">
                          {formatDateTime(viewingRequest.cancelledAt || viewingRequest.updatedAt)}
                        </span>
                      </div>
                      <span className="la-timeline-sub">
                        {viewingRequest.cancelReason || "Leave request withdrawn by employee."}
                      </span>
                    </div>
                  </div>
                ) : null}

                <div className="la-timeline-item">
                  <span className="la-timeline-dot is-gray" />
                  <div className="la-timeline-content">
                    <div className="la-timeline-title-row">
                      <strong className="la-timeline-title">Requested</strong>
                      <span className="la-timeline-time">
                        {formatDateTime(viewingRequest.createdAt)}
                      </span>
                    </div>
                    <span className="la-timeline-sub">Leave request submitted</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="att-modal-actions">
              <button
                type="button"
                className="att-modal-cancel"
                onClick={() => setViewingRequest(null)}
              >
                Close
              </button>
              {canWithdrawOwnLeave(viewingRequest) && (
                <button
                  type="button"
                  className="la-btn-withdraw-outline"
                  onClick={() => {
                    setPendingCancelId(viewingRequest.id);
                  }}
                >
                  Withdraw
                </button>
              )}
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingCancelId)}
        title={cancelCopy?.title ?? "Withdraw leave?"}
        description={cancelCopy?.description}
        confirmLabel={cancelCopy?.confirmLabel ?? "Withdraw"}
        danger
        busy={cancelling}
        onClose={() => !cancelling && setPendingCancelId(null)}
        onConfirm={() => void cancel()}
      />
    </div>
  );
}
