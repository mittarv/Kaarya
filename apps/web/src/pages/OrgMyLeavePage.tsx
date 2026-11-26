import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, CalendarOff, Clock, FileText, Palmtree, Plus, Search, X } from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { useAppSnackbar } from "../lib/app-snackbar";
import { readUser } from "../lib/auth";
import {
  adjustmentLabel,
  buildLeaveTypeOptions,
  canWithdrawOwnLeave,
  localTodayIso,
  resolveSelectedLeaveType,
  withdrawDialogCopy,
} from "../lib/leave";
import type {
  CompOffSummary,
  LeaveBalance,
  LeavePreview,
  LeaveRequest,
  LeaveType,
} from "../lib/types";
import CompOffRequestModal from "../ui/CompOffRequestModal";
import CompOffSummaryCard from "../ui/CompOffSummaryCard";
import ConfirmDialog from "../ui/ConfirmDialog";
import LeaveApplySummary from "../ui/LeaveApplySummary";
import LeavePayTag from "../ui/LeavePayTag";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select from "../ui/Select";
import { useResponsivePageSize } from "../lib/useResponsivePageSize";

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
  profile?: { gender?: string | null } | null;
};

const TEAM_PAGE_SIZE = 10;

const isMaternityLeaveType = (leaveType: { name?: string | null; code?: string | null }) =>
  /\bmaternity\b/i.test(leaveType.name ?? "") ||
  (leaveType.code ?? "").trim().toLowerCase() === "maternity";

const emptyForm = (): RequestForm => ({
  leaveTypeId: "",
  startDate: "",
  endDate: "",
  halfDay: "",
  reason: "",
});

const formatShort = (iso: string | null | undefined) => formatDmy(iso);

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
  const dateStr = formatDmy(d);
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
  combined = false,
  onChanged,
}: {
  permissions: string[];
  onOpenAttendance?: () => void;
  initialApplyOpen?: boolean;
  onClearInitialApply?: () => void;
  isEmployed?: boolean;
  embedded?: boolean;
  focus?: "all" | "requests" | "balance";
  /** Employee attendance screen: one page, no toggle, history beside comp off. */
  combined?: boolean;
  /** Parent screens that show the same requests (pending table, calendar). */
  onChanged?: () => void | Promise<void>;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canCreate = Boolean(isEmployed);
  const canViewTeam = permissions.includes("leave.view");
  const [loading, setLoading] = useState(true);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequestWithTimestamps[]>([]);
  const [teamRequests, setTeamRequests] = useState<LeaveRequest[]>([]);
  const [totalUnfilteredCount, setTotalUnfilteredCount] = useState(0);
  const [profile, setProfile] = useState<SelfProfileLite | null>(null);

  const [filters, setFilters] = useState({
    status: "",
    leaveTypeId: "",
  });

  const [sortField, setSortField] = useState<
    "leaveType" | "dates" | "duration" | "reason" | "status" | ""
  >("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const perPage = useResponsivePageSize({
    containerRef: tableContainerRef,
    measureKey: [requests.length, filters.status, filters.leaveTypeId, sortField, sortDir].join(
      ":",
    ),
  });

  const [calMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reasonMissing, setReasonMissing] = useState(false);
  const [leaveTypeMissing, setLeaveTypeMissing] = useState(false);
  const [datesMissing, setDatesMissing] = useState(false);
  const [viewingRequest, setViewingRequest] = useState<LeaveRequestWithTimestamps | null>(null);

  useEffect(() => {
    if (initialApplyOpen) {
      setForm(emptyForm());
      setReasonMissing(false);
      setLeaveTypeMissing(false);
      setDatesMissing(false);
      setDrawerOpen(true);
      onClearInitialApply?.();
    }
  }, [initialApplyOpen, onClearInitialApply]);

  const [form, setForm] = useState<RequestForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [teamQuery, setTeamQuery] = useState("");
  const [teamPage, setTeamPage] = useState(1);

  const loadCore = useCallback(async () => {
    const historyParams = new URLSearchParams({ mine: "true" });
    if (filters.status) historyParams.set("status", filters.status);
    if (filters.leaveTypeId) historyParams.set("leaveTypeId", filters.leaveTypeId);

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

    const isFemale = (profBody?.data?.profile?.gender ?? "").trim().toLowerCase() === "female";
    setBalances(balBody.data.filter((row) => row.status !== "inactive"));
    setLeaveTypes(
      typesBody.data.filter(
        (row) => row.status?.toLowerCase() === "active" && (isFemale || !isMaternityLeaveType(row)),
      ),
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

  const handleSort = (field: "leaveType" | "dates" | "duration" | "reason" | "status") => {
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
      if (sortField === "leaveType") {
        cmp = (a.leaveType?.name ?? "").localeCompare(b.leaveType?.name ?? "");
      } else if (sortField === "dates") {
        cmp = a.startDate.localeCompare(b.startDate);
      } else if (sortField === "duration") {
        cmp = Number.parseFloat(a.dayCount || "0") - Number.parseFloat(b.dayCount || "0");
      } else if (sortField === "reason") {
        cmp = (a.reason || "").localeCompare(b.reason || "");
      } else if (sortField === "status") {
        cmp = a.status.localeCompare(b.status);
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
  }, [requests, sortField, sortDir]);

  const totalRequestsCount = sortedRequests.length;
  const totalPages = Math.max(1, Math.ceil(totalRequestsCount / perPage));
  useEffect(() => {
    setPage((current) => Math.min(current, totalPages));
  }, [totalPages]);
  const paginatedRequests = useMemo(() => {
    const start = (page - 1) * perPage;
    return sortedRequests.slice(start, start + perPage);
  }, [sortedRequests, page, perPage]);

  const totalAvailableDays = useMemo(() => {
    let sum = 0;
    for (const b of balances) {
      if (b.status && b.status !== "active") continue;
      if (b.paid === false || b.compOff) continue;
      const avail = Number.parseFloat(b.available ?? b.balance ?? "0");
      if (Number.isFinite(avail)) sum += avail;
    }
    return Math.round(sum);
  }, [balances]);

  const filteredTeam = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    if (!q) return teamRequests;
    return teamRequests.filter((row) => (row.membership?.name || "").toLowerCase().includes(q));
  }, [teamQuery, teamRequests]);
  const teamTotalPages = Math.max(1, Math.ceil(filteredTeam.length / TEAM_PAGE_SIZE));
  const teamPageSafe = Math.min(teamPage, teamTotalPages);
  const pagedTeam = filteredTeam.slice(
    (teamPageSafe - 1) * TEAM_PAGE_SIZE,
    teamPageSafe * TEAM_PAGE_SIZE,
  );

  const leaveTypeOptions = useMemo(
    () => buildLeaveTypeOptions(leaveTypes, balances),
    [leaveTypes, balances],
  );

  const fallbackBal = useMemo(
    () => balances.find((b) => b.leaveTypeId === form.leaveTypeId),
    [balances, form.leaveTypeId],
  );
  const selectedType = resolveSelectedLeaveType(form.leaveTypeId, leaveTypes, fallbackBal);
  const selectedBalance = fallbackBal;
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

  const previewReady = Boolean(
    drawerOpen &&
    form.leaveTypeId &&
    form.startDate &&
    form.endDate &&
    form.endDate >= form.startDate,
  );
  const previewHalf = form.startDate === form.endDate && form.halfDay ? form.halfDay : null;
  const previewKey = previewReady
    ? [form.leaveTypeId, form.startDate, form.endDate, previewHalf ?? ""].join("|")
    : "";
  // Results are stored with the inputs they answer, so a slow reply for the
  // previous leave type or dates is never shown against the current selection.
  const [previewResult, setPreviewResult] = useState<{
    key: string;
    data: LeavePreview | null;
  } | null>(null);
  const preview = previewResult?.key === previewKey ? previewResult.data : null;
  const previewLoading = previewReady && previewResult?.key !== previewKey;

  useEffect(() => {
    if (!previewKey) return;
    let cancelled = false;
    const [leaveTypeId, startDate, endDate] = previewKey.split("|");
    const half = previewHalf;
    const timer = window.setTimeout(() => {
      void api<{ success: true; data: LeavePreview }>("/api/org/leave/requests/preview", {
        method: "POST",
        body: JSON.stringify({
          leaveTypeId,
          startDate,
          endDate,
          startHalfDay: half,
          endHalfDay: half,
        }),
      })
        .then((body) => {
          if (!cancelled) setPreviewResult({ key: previewKey, data: body.data });
        })
        .catch(() => {
          if (!cancelled) setPreviewResult({ key: previewKey, data: null });
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [previewKey, previewHalf]);

  const previewIssues = preview?.issues ?? [];
  const blockingIssues = previewIssues.length
    ? previewIssues
    : noticeViolationMessage
      ? [noticeViolationMessage]
      : [];
  const cannotSubmit = blockingIssues.length > 0 || previewLoading;

  const resetApplyForm = () => {
    setForm(emptyForm());
    setReasonMissing(false);
    setLeaveTypeMissing(false);
    setDatesMissing(false);
  };

  const closeApply = () => {
    resetApplyForm();
    setDrawerOpen(false);
  };

  const openApply = () => {
    resetApplyForm();
    setDrawerOpen(true);
  };

  const submitRequest = async () => {
    const typeMissing = !form.leaveTypeId.trim();
    const datesMissingNow = !form.startDate || !form.endDate;
    const reasonMissingNow = !form.reason.trim();
    setLeaveTypeMissing(typeMissing);
    setDatesMissing(datesMissingNow);
    setReasonMissing(reasonMissingNow);
    if (typeMissing) {
      showError("Need to select leave type");
      return;
    }
    if (datesMissingNow) {
      showError("Start date and end date are required.");
      return;
    }
    if (form.startDate < localTodayIso()) {
      showError("Leave can only be requested for today or a future date.");
      return;
    }
    if (reasonMissingNow) {
      showError("Reason is required.");
      return;
    }
    if (blockingIssues.length) {
      showError(blockingIssues[0]!);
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
      closeApply();
      await refresh();
      await onChanged?.();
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
      await onChanged?.();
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
      {combined || embedded ? null : (
        <header className="la-page-head">
          <div>
            <h1>Leave</h1>
          </div>
          <div className="la-page-head-actions">
            {showExtras ? (
              <div
                className="la-segment karya-tabs"
                role="tablist"
                aria-label="Attendance or Leave"
              >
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
          </div>
        </header>
      )}

      {canCreate && showRequests && !combined ? (
        <div className="la-apply-row">
          <button type="button" className="la-btn-primary" onClick={openApply}>
            <Plus size={16} strokeWidth={2.4} aria-hidden />
            <span>Apply for a leave</span>
          </button>
        </div>
      ) : null}

      {/* Row of leave balance cards */}
      {showBalances && !combined ? (
        <section className="la-balance-four-grid">
          {balances.map((row, index) => {
            const totalAllotted = Number.parseFloat(
              row.entitlement ??
                (row.annualAllowance !== null && row.annualAllowance !== undefined
                  ? String(row.annualAllowance)
                  : row.balance || "0"),
            );
            const pct = ringPercent(row.used || "0", totalAllotted);
            const adjusted = adjustmentLabel(row);
            const stripeClass = ["stripe-blue", "stripe-orange", "stripe-purple", "stripe-green"][
              index % 4
            ];

            return (
              <article key={row.leaveTypeId} className={`la-card-stripe ${stripeClass}`}>
                <div className="la-stripe-top">
                  <div className="la-stripe-heading">
                    <span className="la-stripe-title">{row.leaveTypeName}</span>
                    <LeavePayTag paid={row.paid} />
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
                  <p className="la-stripe-pending">
                    Pending {formatDays(row.pending ?? "0")}
                    {adjusted ? <span className="la-stripe-adjusted"> · {adjusted}</span> : null}
                  </p>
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
      {showRequests && !combined ? (
        <section className="la-middle-row">
          {/* Left: Leave History Card */}
          <div className="att-history-card">
            <div className="att-history-header-row">
              <h3>Leave history</h3>
              {totalUnfilteredCount > 0 ? (
                <div className="att-filters-group">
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
                </div>
              ) : null}
            </div>

            {totalRequestsCount > 0 ? (
              <div ref={tableContainerRef} className="att-table-container">
                <table className="att-custom-table">
                  <thead>
                    <tr>
                      {(
                        [
                          ["leaveType", "Leave type"],
                          ["dates", "Dates"],
                          ["duration", "Duration"],
                          ["reason", "Reason"],
                          ["status", "Status"],
                        ] as const
                      ).map(([field, label]) => (
                        <th
                          key={field}
                          className="is-sortable"
                          aria-sort={
                            sortField === field
                              ? sortDir === "asc"
                                ? "ascending"
                                : "descending"
                              : "none"
                          }
                          onClick={() => handleSort(field)}
                        >
                          <span className="la-th-content">
                            {label}{" "}
                            <ArrowUpDown
                              size={12}
                              className={`la-sort-icon ${sortField === field ? "is-active" : ""}`}
                            />
                          </span>
                        </th>
                      ))}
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
                                className="text-btn view-action"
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
                <p>
                  {totalUnfilteredCount > 0
                    ? "No leave requests match the selected filters."
                    : "You have not submitted any leave requests yet."}
                </p>
              </div>
            )}

            {/* Pagination */}
            {totalRequestsCount > 0 ? (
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
        </section>
      ) : null}

      {/* Bottom Row: Team Leave Calendar (50%) + Comp off (50%) */}
      {showExtras && !combined ? (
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
                onChange={(e) => {
                  setTeamQuery(e.target.value);
                  setTeamPage(1);
                }}
                placeholder="Search team members…"
                aria-label="Search team members"
              />
            </div>

            {filteredTeam.length ? (
              <div className="la-team-members-list">
                {pagedTeam.map((row) => {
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

            {teamTotalPages > 1 ? (
              <div className="la-team-pager">
                <span>
                  Showing {(teamPageSafe - 1) * TEAM_PAGE_SIZE + 1}–
                  {Math.min(teamPageSafe * TEAM_PAGE_SIZE, filteredTeam.length)} of{" "}
                  {filteredTeam.length}
                </span>
                <div className="la-team-pager-btns">
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    aria-label="Previous team leave page"
                    disabled={teamPageSafe <= 1}
                    onClick={() => setTeamPage(Math.max(1, teamPageSafe - 1))}
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    aria-label="Next team leave page"
                    disabled={teamPageSafe >= teamTotalPages}
                    onClick={() => setTeamPage(Math.min(teamTotalPages, teamPageSafe + 1))}
                  >
                    ›
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          <CompOffSummaryCard canRequest={canCreate} />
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
                onClick={closeApply}
              >
                <X size={18} />
              </button>
            </div>

            <div className="att-form-grid">
              <div className="att-form-field">
                <label className="att-form-label" htmlFor="apply-leave-type">
                  Leave type <span className="req">*</span>
                  {form.leaveTypeId ? <LeavePayTag paid={selectedType?.paid} /> : null}
                </label>
                <Select
                  id="apply-leave-type"
                  value={form.leaveTypeId}
                  placeholder={
                    loading && leaveTypeOptions.length <= 1
                      ? "Loading leave types…"
                      : "Select Leave Type"
                  }
                  onChange={(val) => {
                    setLeaveTypeMissing(false);
                    setForm((c) => ({ ...c, leaveTypeId: val }));
                  }}
                  options={leaveTypeOptions}
                  disabled={loading && leaveTypeOptions.length <= 1}
                />
                {leaveTypeMissing ? (
                  <span className="la-field-error" role="alert">
                    Need to select leave type
                  </span>
                ) : null}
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
                    onChange={(e) => {
                      setDatesMissing(false);
                      setForm((c) => ({
                        ...c,
                        startDate: e.target.value,
                        endDate:
                          !c.endDate || c.endDate < e.target.value ? e.target.value : c.endDate,
                      }));
                    }}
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
                    onChange={(e) => {
                      setDatesMissing(false);
                      setForm((c) => ({ ...c, endDate: e.target.value }));
                    }}
                  />
                </div>
              </div>
              {datesMissing ? (
                <span className="la-field-error" role="alert">
                  Start date and end date are required.
                </span>
              ) : null}

              {/* Duration: 3 radio cards (Figma Image 5) */}
              <div className="att-form-field">
                <span className="att-form-label">Duration</span>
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

              {previewReady ? (
                <LeaveApplySummary
                  preview={preview}
                  loading={previewLoading}
                  fallbackTypeName={selectedType?.name ?? selectedBalance?.leaveTypeName ?? "Leave"}
                  issues={blockingIssues}
                />
              ) : null}
            </div>

            <div className="att-modal-actions">
              <button
                type="button"
                className="att-modal-cancel"
                disabled={saving}
                onClick={closeApply}
              >
                Cancel
              </button>
              <button type="submit" className="att-modal-submit" disabled={saving || cannotSubmit}>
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
                <dd>
                  {viewingRequest.leaveType?.name ?? "Leave"}
                  <LeavePayTag paid={viewingRequest.leaveType?.paid} />
                </dd>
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

const balanceDays = (row: LeaveBalance) => {
  const num = Number.parseFloat(row.available ?? row.balance ?? "0");
  if (Number.isNaN(num)) return "0 days";
  const text = Number.isInteger(num) ? String(num) : num.toFixed(1);
  return `${text} ${num === 1 ? "day" : "days"}`;
};

export function LeaveBalanceTable({ onApply }: { onApply?: () => void }) {
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [comp, setComp] = useState<CompOffSummary | null>(null);
  const [compOpen, setCompOpen] = useState(false);

  useEffect(() => {
    void api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances")
      .then((body) => setBalances(body.data))
      .catch(() => setBalances([]));
    void api<{ success: true; data: CompOffSummary }>("/api/org/leave/comp-off/summary")
      .then((body) => setComp(body.data))
      .catch(() => setComp({ enabled: false }));
  }, []);

  return (
    <div className="att-card-box att-leave-details lb-balance">
      <div className="lb-head">
        <h3>Your Leave Balance</h3>
        <p>Available balances for the current leave year.</p>
      </div>
      {balances === null ? (
        <LoadingMark label="Loading leave" />
      ) : balances.length ? (
        <ul className="lb-rows">
          {balances.map((row) => {
            const unpaid = row.paid === false && !row.compOff;
            return (
              <li key={row.leaveTypeId}>
                <span>
                  <strong>{row.leaveTypeName}</strong>
                  {unpaid ? <small>Not applicable to paid balance</small> : null}
                </span>
                {unpaid ? null : <b>{balanceDays(row)}</b>}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="att-leave-details-empty">No leave balances are available yet.</p>
      )}
      <div className="lb-actions">
        {onApply ? (
          <button type="button" className="la-btn-primary lb-apply" onClick={onApply}>
            <FileText size={16} aria-hidden />
            <span>Apply for Leave</span>
          </button>
        ) : null}
        <button
          type="button"
          className="lb-comp"
          disabled={!comp?.enabled}
          onClick={() => setCompOpen(true)}
        >
          <Clock size={16} aria-hidden />
          <span>Apply Comp Off</span>
        </button>
      </div>
      {comp?.enabled ? (
        <CompOffRequestModal
          open={compOpen}
          validityDays={comp.leaveType.validityDays}
          leaveTypeName={comp.leaveType.name}
          onClose={() => setCompOpen(false)}
          onSubmitted={() => {
            void api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances")
              .then((body) => setBalances(body.data))
              .catch(() => undefined);
          }}
        />
      ) : null}
    </div>
  );
}
