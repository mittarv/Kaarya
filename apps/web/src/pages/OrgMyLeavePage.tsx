import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpDown,
  Calendar,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Palmtree,
  Plus,
  Sparkles,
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

const balanceTone = (index: number) => {
  const tones = ["is-accent-0", "is-accent-1", "is-accent-2", "is-accent-3"];
  return tones[index % tones.length]!;
};

const balanceIconFor = (index: number) => {
  const icons = [Calendar, Zap, Star, Sparkles];
  return icons[index % icons.length]!;
};

const ringPercent = (used: string | undefined, allotted: number | null | undefined) => {
  const u = Number.parseFloat(used || "0");
  const a = allotted && allotted > 0 ? allotted : 0;
  if (!a) return 0;
  return Math.min(100, Math.round((u / a) * 100));
};

const formatDays = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined || value === "") return "0.0";
  const num = typeof value === "number" ? value : Number.parseFloat(String(value));
  if (Number.isNaN(num)) return "0.0";
  return num.toFixed(1);
};

function OrgMyLeavePage({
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
  /** When true, hide page chrome — parent (My attendance) owns the Attendance | Requests tabs. */
  embedded?: boolean;
  /** Sidebar panes show requests or balances on their own. */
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
  const [profile, setProfile] = useState<SelfProfileLite | null>(null);

  const [filters, setFilters] = useState({
    status: "",
    leaveTypeId: "",
    from: `${new Date().getFullYear()}-01-01`,
    to: `${new Date().getFullYear()}-12-31`,
  });

  const [sortField, setSortField] = useState<
    "dates" | "duration" | "reason" | "status" | "appliedOn" | ""
  >("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const perPage = 5;

  const calMonth = useMemo(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  }, []);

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

  const [totalUnfilteredCount, setTotalUnfilteredCount] = useState<number | null>(null);

  const resetFilters = useCallback(() => {
    setFilters({
      status: "",
      leaveTypeId: "",
      from: `${new Date().getFullYear()}-01-01`,
      to: `${new Date().getFullYear()}-12-31`,
    });
    setPage(1);
  }, []);

  const loadCore = useCallback(async () => {
    const historyParams = new URLSearchParams({ mine: "true" });
    if (filters.status) historyParams.set("status", filters.status);
    if (filters.leaveTypeId) historyParams.set("leaveTypeId", filters.leaveTypeId);
    if (filters.from) historyParams.set("from", filters.from);
    if (filters.to) historyParams.set("to", filters.to);

    const [balBody, typesBody, reqBody, profBody, allReqBody] = await Promise.all([
      api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances"),
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
      api<{ success: true; data: LeaveRequestWithTimestamps[] }>(
        `/api/org/leave/requests?${historyParams}`,
      ),
      api<{ success: true; data: SelfProfileLite }>("/api/org/me/profile").catch(() => null),
      api<{ success: true; data: LeaveRequest[] }>("/api/org/leave/requests?mine=true").catch(
        () => ({
          success: true as const,
          data: [],
        }),
      ),
    ]);

    setBalances(balBody.data.filter((row) => row.status !== "inactive"));
    setLeaveTypes(typesBody.data.filter((row) => row.status === "active"));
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
      showError(err instanceof Error ? err.message : "Could not load leave."),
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

  const leaveUtilization = useMemo(() => {
    let entitlement = 0;
    let used = 0;
    let balance = 0;
    for (const row of balances) {
      const allotted = Number.parseFloat(
        row.entitlement ??
          (row.annualAllowance !== null && row.annualAllowance !== undefined
            ? String(row.annualAllowance)
            : row.balance || "0"),
      );
      const usedVal = Number.parseFloat(row.used || "0");
      const balVal = Number.parseFloat(row.balance || "0");
      entitlement += Number.isFinite(allotted) ? allotted : 0;
      used += Number.isFinite(usedVal) ? usedVal : 0;
      balance += Number.isFinite(balVal) ? balVal : 0;
    }
    const pct = entitlement > 0 ? Math.min(100, Math.round((used / entitlement) * 100)) : 0;
    return {
      entitlement: Math.round(entitlement),
      used: Math.round(used),
      balance: Math.round(balance),
      pct,
    };
  }, [balances]);

  const filteredTeam = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    if (!q) return teamRequests.slice(0, 12);
    return teamRequests
      .filter((row) => (row.membership?.name || "").toLowerCase().includes(q))
      .slice(0, 12);
  }, [teamQuery, teamRequests]);

  const selectedType = leaveTypes.find((t) => t.id === form.leaveTypeId);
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

  const estimatedDays = useMemo(() => {
    if (!form.startDate || !form.endDate) return 1;
    if (form.startDate === form.endDate && form.halfDay) return 0.5;
    const startMs = Date.parse(`${form.startDate}T00:00:00Z`);
    const endMs = Date.parse(`${form.endDate}T00:00:00Z`);
    const msPerDay = 24 * 60 * 60 * 1000;
    const count = Math.max(1, Math.round((endMs - startMs) / msPerDay) + 1);
    return count;
  }, [form.startDate, form.endDate, form.halfDay]);

  const formatLeaveStat = (val: number | string | undefined | null) => {
    const n = Number(val) || 0;
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  };

  const statTotal =
    selectedBalance?.entitlement ??
    selectedType?.annualAllowance ??
    selectedBalance?.annualAllowance ??
    0;
  const statAccrued = selectedBalance?.annualAllowance ?? selectedType?.annualAllowance ?? 0;
  const statUsed = Number.parseFloat(selectedBalance?.used || "0");
  const statAvailable = Number.parseFloat(
    selectedBalance?.available ?? selectedBalance?.balance ?? String(statTotal),
  );
  const isPaidLeave = selectedType?.paid ?? selectedBalance?.paid ?? true;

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
  const hasRecords = (totalUnfilteredCount ?? requests.length) > 0;
  const pageTitle = focus === "balance" ? "Leave Balance" : "Leave Requests";
  const pageLede =
    focus === "balance"
      ? "Days available across your leave types."
      : "Submit time off and track your leave requests.";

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
            <h1>{pageTitle}</h1>
            <p className="lede">{pageLede}</p>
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
                <Plus size={16} strokeWidth={2.2} aria-hidden />
                <span>Apply for leave</span>
              </button>
            ) : null}
          </div>
        </header>
      )}

      {embedded && canCreate && showRequests ? (
        <div className="section-head" style={{ marginBottom: "1rem" }}>
          <div className="section-head-copy" />
          <div className="section-head-actions">
            <button type="button" className="la-btn-primary" onClick={openApply}>
              <Plus size={16} strokeWidth={2.2} aria-hidden />
              <span>Apply for leave</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* Leave Balance Views */}
      {showBalances ? (
        <>
          <div className="la-balance-hero">
            {/* Overall Leave Utilization Card */}
            <article className="la-util-card">
              <h2 className="la-util-title">Overall Leave Utilization</h2>
              <div className="la-util-body">
                <div className="la-donut-wrap" aria-label={`${leaveUtilization.pct}% used`}>
                  <svg className="la-donut-svg" viewBox="0 0 36 36">
                    <path
                      className="la-donut-bg"
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                    <path
                      className="la-donut-val"
                      strokeDasharray={`${leaveUtilization.pct}, 100`}
                      d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                    />
                  </svg>
                  <div className="la-donut-center">
                    <strong>{leaveUtilization.pct}%</strong>
                    <span>Used</span>
                  </div>
                </div>
                <dl className="la-util-stats">
                  <div>
                    <dt>Total Entitlement</dt>
                    <dd>{leaveUtilization.entitlement} days</dd>
                  </div>
                  <div>
                    <dt>Total Used</dt>
                    <dd>{leaveUtilization.used} days</dd>
                  </div>
                  <div>
                    <dt>Balance</dt>
                    <dd>{leaveUtilization.balance} days</dd>
                  </div>
                </dl>
              </div>
            </article>

            {/* Individual Leave Type Cards */}
            {balances.map((row, index) => {
              const totalAllotted = Number.parseFloat(
                row.entitlement ??
                  (row.annualAllowance !== null && row.annualAllowance !== undefined
                    ? String(row.annualAllowance)
                    : row.balance || "0"),
              );
              const pct = ringPercent(row.used || "0", totalAllotted);
              const IconComp = balanceIconFor(index);
              const adjusted = adjustmentLabel(row);
              return (
                <article
                  key={row.leaveTypeId}
                  className={`la-balance-card-v2 ${balanceTone(index)}`}
                >
                  <div className="la-balance-v2-top">
                    <div className="la-balance-v2-head">
                      <IconComp size={16} className="la-balance-v2-icon" />
                      <h3>{row.leaveTypeName}</h3>
                      {adjusted ? <span className="la-adjusted-tag">({adjusted})</span> : null}
                    </div>
                    <div className="la-balance-v2-gauge" aria-hidden>
                      <svg className="la-gauge-svg" viewBox="0 0 36 36">
                        <path
                          className="la-gauge-bg"
                          d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                        />
                        <path
                          className="la-gauge-val"
                          strokeDasharray={`${pct}, 100`}
                          d="M18 2.0845 a 15.9155 15.9155 0 0 1 0 31.831 a 15.9155 15.9155 0 0 1 0 -31.831"
                        />
                      </svg>
                      <span>{pct}%</span>
                    </div>
                  </div>
                  <div className="la-balance-v2-copy">
                    <p className="la-balance-v2-avail">
                      <strong>{formatDays(row.available ?? row.balance ?? "0")}</strong> days
                      available
                    </p>
                    <p className="la-balance-v2-sub">Pending {formatDays(row.pending ?? "0")}</p>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Leave balance details table */}
          <section className="la-table-card">
            <div className="la-table-card-head">
              <h2>Leave balance details</h2>
            </div>
            {balances.length ? (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Leave type ⇅</th>
                      <th>Entitlement (days) ⇅</th>
                      <th>Used (days) ⇅</th>
                      <th>Balance (days) ⇅</th>
                      <th>Validity period ⇅</th>
                    </tr>
                  </thead>
                  <tbody>
                    {balances.map((row) => {
                      const totalAllotted = Number.parseFloat(
                        row.entitlement ??
                          (row.annualAllowance !== null && row.annualAllowance !== undefined
                            ? String(row.annualAllowance)
                            : row.balance || "0"),
                      );
                      const pct = ringPercent(row.used || "0", totalAllotted);
                      const currentYear = new Date().getFullYear();
                      const pendingVal = Number.parseFloat(row.pending ?? "0");
                      const adjusted = adjustmentLabel(row);
                      return (
                        <tr key={row.leaveTypeId}>
                          <td className="is-strong">
                            {row.leaveTypeName}
                            {row.leaveTypeCode ? ` (${row.leaveTypeCode})` : ""}
                          </td>
                          <td>
                            {formatDays(
                              row.entitlement ??
                                (row.annualAllowance !== null && row.annualAllowance !== undefined
                                  ? String(row.annualAllowance)
                                  : (row.balance ?? "0")),
                            )}
                            {adjusted ? (
                              <span className="la-adjusted-tag">({adjusted})</span>
                            ) : null}
                          </td>
                          <td>{formatDays(row.used ?? "0")}</td>
                          <td>
                            <span>
                              {formatDays(row.available ?? row.balance ?? "0")} ({pct}%)
                            </span>
                            {pendingVal > 0 ? (
                              <span
                                style={{
                                  display: "block",
                                  fontSize: "0.8rem",
                                  color: "var(--muted)",
                                }}
                              >
                                {formatDays(row.pending ?? "0")} pending
                              </span>
                            ) : null}
                          </td>
                          <td className="is-muted-cell">
                            01 Jan {currentYear} – 31 Dec {currentYear}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="la-empty-panel">
                <p>No leave balances available for your profile.</p>
              </div>
            )}
          </section>
        </>
      ) : null}

      {/* Leave Requests View */}
      {showRequests ? (
        <>
          {/* Top Filter Card - only rendered when user has leave request records */}
          {hasRecords ? (
            <section className="la-filters-card">
              <div className="la-filter-col">
                <label htmlFor="la-filter-leave-type">Leave type</label>
                <Select
                  id="la-filter-leave-type"
                  value={filters.leaveTypeId}
                  placeholder="All leave types"
                  onChange={(val) => {
                    setFilters((c) => ({ ...c, leaveTypeId: val }));
                    setPage(1);
                  }}
                  options={[
                    { value: "", label: "All leave types" },
                    ...leaveTypes.map((t) => ({ value: t.id, label: t.name })),
                  ]}
                />
              </div>

              <div className="la-filter-col">
                <label htmlFor="la-filter-status">Status</label>
                <Select
                  id="la-filter-status"
                  value={filters.status}
                  placeholder="All statuses"
                  onChange={(val) => {
                    setFilters((c) => ({ ...c, status: val }));
                    setPage(1);
                  }}
                  options={[
                    { value: "", label: "All statuses" },
                    { value: "approved", label: "Approved" },
                    { value: "pending", label: "Pending" },
                    { value: "rejected", label: "Rejected" },
                    { value: "cancelled", label: "Cancelled" },
                  ]}
                />
              </div>

              <div className="la-filter-col">
                <label htmlFor="la-filter-from">From date</label>
                <div className="la-date-input-wrap">
                  <input
                    id="la-filter-from"
                    type="date"
                    value={filters.from}
                    onChange={(e) => {
                      setFilters((c) => ({ ...c, from: e.target.value }));
                      setPage(1);
                    }}
                    aria-label="From date"
                  />
                </div>
              </div>

              <div className="la-filter-col">
                <label htmlFor="la-filter-to">To date</label>
                <div className="la-date-input-wrap">
                  <input
                    id="la-filter-to"
                    type="date"
                    value={filters.to}
                    onChange={(e) => {
                      setFilters((c) => ({ ...c, to: e.target.value }));
                      setPage(1);
                    }}
                    aria-label="To date"
                  />
                </div>
              </div>
            </section>
          ) : null}

          {/* Main Requests Table Card */}
          <section className="la-table-card">
            <div className="la-table-card-head">
              <h2>My requests</h2>
              <span className="la-badge-count">{totalRequestsCount}</span>
            </div>

            {!hasRecords ? (
              <div className="la-empty-panel">
                <div className="la-empty-icon-wrap">
                  <CalendarOff size={36} />
                </div>
                <h3>No leave requests yet</h3>
                <p>Your personal leave history will appear here once you submit a request.</p>
                {canCreate ? (
                  <button type="button" className="la-btn-primary" onClick={openApply}>
                    <Plus size={16} strokeWidth={2.2} aria-hidden />
                    <span>Apply for leave</span>
                  </button>
                ) : null}
              </div>
            ) : totalRequestsCount > 0 ? (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Leave type</th>
                      <th
                        className="la-sortable-th"
                        onClick={() => handleSort("dates")}
                        tabIndex={0}
                        role="button"
                        aria-label="Sort by Dates"
                      >
                        <span>Dates</span>
                        <ArrowUpDown size={14} className="la-sort-icon" />
                      </th>
                      <th
                        className="la-sortable-th"
                        onClick={() => handleSort("duration")}
                        tabIndex={0}
                        role="button"
                        aria-label="Sort by Duration"
                      >
                        <span>Duration</span>
                        <ArrowUpDown size={14} className="la-sort-icon" />
                      </th>
                      <th
                        className="la-sortable-th"
                        onClick={() => handleSort("reason")}
                        tabIndex={0}
                        role="button"
                        aria-label="Sort by Reason"
                      >
                        <span>Reason</span>
                        <ArrowUpDown size={14} className="la-sort-icon" />
                      </th>
                      <th
                        className="la-sortable-th"
                        onClick={() => handleSort("status")}
                        tabIndex={0}
                        role="button"
                        aria-label="Sort by Status"
                      >
                        <span>Status</span>
                        <ArrowUpDown size={14} className="la-sort-icon" />
                      </th>
                      <th
                        className="la-sortable-th"
                        onClick={() => handleSort("appliedOn")}
                        tabIndex={0}
                        role="button"
                        aria-label="Sort by Applied on"
                      >
                        <span>Applied on</span>
                        <ArrowUpDown size={14} className="la-sort-icon" />
                      </th>
                      <th className="is-actions">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedRequests.map((row) => {
                      const canWithdraw = canWithdrawOwnLeave(row);
                      const daysVal = Number.parseFloat(row.dayCount || "0");

                      return (
                        <tr key={row.id}>
                          <td className="is-strong">{row.leaveType?.name ?? row.leaveTypeId}</td>
                          <td>
                            {formatShort(row.startDate)}
                            {row.endDate !== row.startDate ? ` – ${formatShort(row.endDate)}` : ""}
                          </td>
                          <td>
                            {daysVal} day{daysVal === 1 ? "" : "s"}
                          </td>
                          <td className="muted">{row.reason?.trim() || "—"}</td>
                          <td>
                            <span className={`la-status-pill ${statusClass(row.status)}`}>
                              {row.status}
                            </span>
                          </td>
                          <td className="is-muted-cell">{formatShort(row.createdAt)}</td>
                          <td className="is-actions">
                            <div className="la-actions-cell">
                              <button
                                type="button"
                                className="la-btn-view"
                                onClick={() => setViewingRequest(row)}
                              >
                                View
                              </button>
                              {canWithdraw && (
                                <button
                                  type="button"
                                  className="la-btn-withdraw"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPendingCancelId(row.id);
                                  }}
                                >
                                  Withdraw
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="la-empty-panel">
                <div className="la-empty-icon-wrap">
                  <CalendarOff size={36} />
                </div>
                <h3>No requests found</h3>
                <p>No leave requests match the selected filters.</p>
                <button type="button" className="la-btn-cancel" onClick={resetFilters}>
                  Reset filters
                </button>
              </div>
            )}

            {/* Pagination Controls */}
            <div className="la-pagination-wrap">
              <span className="la-pagination-info">
                {totalRequestsCount === 0
                  ? "Showing 0–0 of 0"
                  : `Showing ${(page - 1) * perPage + 1}-${Math.min(page * perPage, totalRequestsCount)} of ${totalRequestsCount} requests`}
              </span>
              {hasRecords && totalRequestsCount > 0 ? (
                <div className="la-pager">
                  <button
                    type="button"
                    className="la-pager-btn"
                    aria-label="Previous page"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft size={16} />
                  </button>
                  {Array.from({ length: totalPages }).map((_, i) => (
                    <button
                      key={i + 1}
                      type="button"
                      className={`la-pager-btn${page === i + 1 ? " is-active" : ""}`}
                      onClick={() => setPage(i + 1)}
                    >
                      {i + 1}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="la-pager-btn"
                    aria-label="Next page"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  >
                    <ChevronRight size={16} />
                  </button>
                </div>
              ) : null}
            </div>
          </section>
        </>
      ) : null}

      {/* Team / Extras View (When focus === "all") */}
      {showExtras ? (
        <div className="la-bottom-grid">
          {canViewTeam ? (
            <section className="card card-compact">
              <div className="section-head">
                <div className="section-head-copy">
                  <h2>Team leave calendar</h2>
                </div>
                <input
                  className="la-team-search"
                  value={teamQuery}
                  onChange={(e) => setTeamQuery(e.target.value)}
                  placeholder="Search team"
                  aria-label="Search team"
                />
              </div>
              {filteredTeam.length ? (
                <ul className="la-team-list">
                  {filteredTeam.map((row) => (
                    <li key={row.id}>
                      <span className="la-team-bar" aria-hidden />
                      <div>
                        <strong>{row.membership?.name ?? "Teammate"}</strong>
                        <span className="muted">
                          {formatShort(row.startDate)}
                          {row.endDate !== row.startDate
                            ? ` – ${formatShort(row.endDate)}`
                            : ""} · {row.leaveType?.name ?? "Leave"}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No approved team leave this month in your scope.</p>
              )}
            </section>
          ) : null}

          <section className="card card-compact">
            <h2>Comp-Off</h2>
            <p className="lede">Credits appear after HR verifies holiday work or overtime.</p>
            <p className="muted">
              Use Apply Leave with a Comp-Off leave type when your entity has one configured.
            </p>
          </section>

          <section className="card card-compact">
            <h2>Leave policy</h2>
            <dl className="la-policy-dl">
              <div>
                <dt>Leave types</dt>
                <dd>{leaveTypes.length} active</dd>
              </div>
              <div>
                <dt>Carry-forward</dt>
                <dd>
                  {leaveTypes.some((t) => t.carryForward)
                    ? "Enabled on one or more types"
                    : "Not enabled"}
                </dd>
              </div>
            </dl>
            <p className="muted">Balances and rules come from your entity leave types.</p>
          </section>
        </div>
      ) : null}

      {/* Modal 1: Apply for a leave */}
      {drawerOpen ? (
        <div className="la-modal-overlay" role="presentation">
          <form
            className="la-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="apply-leave-title"
            onSubmit={(e) => {
              e.preventDefault();
              void submitRequest();
            }}
          >
            <div className="la-apply-header">
              <h2 id="apply-leave-title">Apply for a leave</h2>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="la-apply-body">
              <div className="la-form-group">
                <label htmlFor="apply-leave-type">
                  Leave type <span className="req">*</span>
                </label>
                <Select
                  id="apply-leave-type"
                  value={form.leaveTypeId}
                  placeholder="Select Leave Type"
                  onChange={(val) => setForm((c) => ({ ...c, leaveTypeId: val }))}
                  options={leaveTypes.map((t) => ({ value: t.id, label: t.name }))}
                />
                <span className="la-field-hint">
                  Choose the type of leave you want to apply for.
                </span>
              </div>

              <div className="la-dates-row">
                <div className="la-form-group">
                  <label htmlFor="apply-start-date">
                    Start date <span className="req">*</span>
                  </label>
                  <input
                    id="apply-start-date"
                    type="date"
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

                <div className="la-form-group">
                  <label htmlFor="apply-end-date">
                    End date <span className="req">*</span>
                  </label>
                  <input
                    id="apply-end-date"
                    type="date"
                    value={form.endDate}
                    min={form.startDate || localTodayIso()}
                    onChange={(e) => setForm((c) => ({ ...c, endDate: e.target.value }))}
                    required
                  />
                </div>
              </div>

              <div className="la-form-group">
                <label>
                  Duration <span className="req">*</span>
                </label>
                <div className="la-duration-cards">
                  <button
                    type="button"
                    className={`la-duration-card${form.halfDay === "" ? " is-selected" : ""}`}
                    onClick={() => setForm((c) => ({ ...c, halfDay: "" }))}
                  >
                    <span className="la-radio-dot" />
                    <span>Full day</span>
                  </button>
                  {selectedType?.halfDayAllowed !== false ? (
                    <>
                      <button
                        type="button"
                        className={`la-duration-card${form.halfDay === "am" ? " is-selected" : ""}`}
                        onClick={() => setForm((c) => ({ ...c, halfDay: "am" }))}
                      >
                        <span className="la-radio-dot" />
                        <span>Half day (AM)</span>
                      </button>
                      <button
                        type="button"
                        className={`la-duration-card${form.halfDay === "pm" ? " is-selected" : ""}`}
                        onClick={() => setForm((c) => ({ ...c, halfDay: "pm" }))}
                      >
                        <span className="la-radio-dot" />
                        <span>Half day (PM)</span>
                      </button>
                    </>
                  ) : null}
                </div>
              </div>

              <div className="la-form-group">
                <label htmlFor="apply-reason">
                  Reason <span className="req">*</span>
                </label>
                <textarea
                  id="apply-reason"
                  rows={4}
                  maxLength={300}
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
                <span className="la-char-counter">{form.reason.length}/300</span>
              </div>

              {selectedType ? (
                <div className="la-application-summary">
                  <div className="la-application-summary-title">
                    Application for {selectedType.name}: {estimatedDays}{" "}
                    {estimatedDays === 1 ? "day" : "days"}
                  </div>
                  <div className="la-application-summary-meta">
                    Total: {formatLeaveStat(statTotal)} days | Accrued:{" "}
                    {formatLeaveStat(statAccrued)} days | Used: {formatLeaveStat(statUsed)} days |
                    Available: {formatLeaveStat(statAvailable)} days
                  </div>
                  <div className="la-application-summary-paid">
                    {estimatedDays} {estimatedDays === 1 ? "day" : "days"} will be as{" "}
                    {isPaidLeave ? "paid" : "unpaid"} leave.
                  </div>
                  {isNoticeViolated ? (
                    <div className="la-application-summary-error">{noticeViolationMessage}</div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="la-modal-actions">
              <button
                type="button"
                className="la-btn-cancel"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="la-btn-submit" disabled={saving || isNoticeViolated}>
                {saving ? "Submitting…" : "Submit for Approval"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Modal 2: Leave Request Details */}
      {viewingRequest ? (
        <div className="la-modal-overlay" role="presentation">
          <div
            className="la-modal-card la-details-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="details-leave-title"
          >
            <div className="la-apply-header">
              <div className="la-details-head-left">
                <div className="la-details-icon-box">
                  <Palmtree size={22} />
                </div>
                <div>
                  <h2 id="details-leave-title">
                    {viewingRequest.leaveType?.name ?? "Leave Request"}
                  </h2>
                  <span className="la-details-req-id">{getRequestId(viewingRequest)}</span>
                </div>
              </div>
              <div className="la-details-head-right">
                <span className={`la-status-pill ${statusClass(viewingRequest.status)}`}>
                  {viewingRequest.status}
                </span>
                <button
                  type="button"
                  className="guide-modal-close"
                  aria-label="Close"
                  onClick={() => setViewingRequest(null)}
                >
                  <X size={18} />
                </button>
              </div>
            </div>

            {/* 3x3 Employee & Request Info Grid */}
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
                <dd>
                  {formatShort(viewingRequest.startDate)}
                  {viewingRequest.endDate !== viewingRequest.startDate
                    ? ` – ${formatShort(viewingRequest.endDate)}`
                    : ""}
                </dd>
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
              <h3>Leave dates</h3>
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
              <h3>Reason for leave</h3>
              <div className="la-reason-box">
                {viewingRequest.reason?.trim() || "No reason provided."}
              </div>
            </div>

            {/* Request timeline */}
            <div className="la-details-section">
              <h3>Request timeline</h3>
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

                {/* Initial Request step */}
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

            <div className="la-modal-actions">
              <button
                type="button"
                className="la-btn-cancel"
                onClick={() => setViewingRequest(null)}
              >
                Close
              </button>
              {canWithdrawOwnLeave(viewingRequest) && (
                <button
                  type="button"
                  className="la-btn-withdraw"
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

export default OrgMyLeavePage;
