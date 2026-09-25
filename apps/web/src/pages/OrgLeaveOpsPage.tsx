import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { api, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type {
  AttendanceRegularization,
  LeaveBalance,
  LeaveRequest,
  LeaveType,
  PeopleDirectory,
} from "../lib/types";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";

type RequestForm = {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: "" | "am" | "pm";
  endHalfDay: "" | "am" | "pm";
  reason: string;
};

const emptyForm = (): RequestForm => ({
  leaveTypeId: "",
  startDate: "",
  endDate: "",
  startHalfDay: "",
  endHalfDay: "",
  reason: "",
});

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}`;
}

function dateKey(date: Date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function parseDateKey(value: string) {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  return new Date(year!, (month ?? 1) - 1, day ?? 1);
}

function formatPretty(value: string) {
  return parseDateKey(value).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function formatWeekday(value: string) {
  return parseDateKey(value).toLocaleDateString("en-GB", { weekday: "short" });
}

function formatLongDay(value: string) {
  return parseDateKey(value).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function formatClock(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

function shiftMonth(yearMonth: string, delta: number) {
  const cursor = parseDateKey(`${yearMonth}-01`);
  cursor.setMonth(cursor.getMonth() + delta);
  return monthKey(cursor);
}

function leaveTone(name: string, code: string) {
  const key = `${code} ${name}`.toLowerCase();
  if (/\bsick\b|\bsl\b/.test(key)) return "rose";
  if (/privilege|earned|\bpl\b/.test(key)) return "green";
  if (/comp/.test(key)) return "amber";
  if (/wfh|work from home/.test(key)) return "pink";
  if (/casual|\bcl\b/.test(key)) return "blue";
  return "slate";
}

function coversDay(row: LeaveRequest, day: string) {
  return row.startDate.slice(0, 10) <= day && row.endDate.slice(0, 10) >= day;
}

function monthCells(yearMonth: string) {
  const first = parseDateKey(`${yearMonth}-01`);
  const start = new Date(first);
  start.setDate(1 - first.getDay());
  return Array.from({ length: 42 }, (_, index) => {
    const cursor = new Date(start);
    cursor.setDate(start.getDate() + index);
    return {
      key: dateKey(cursor),
      day: cursor.getDate(),
      outside: monthKey(cursor) !== yearMonth,
    };
  });
}

export default function OrgLeaveOpsPage({
  permissions,
  mode = "leave",
  applyOpen,
  onApplyOpenChange,
  onOpenAttendance,
  isEmployed = true,
}: {
  permissions: string[];
  mode?:
    "approvals" | "leave" | "request" | "requests" | "adjust" | "inbox" | "regularization" | "team";
  applyOpen?: boolean;
  onApplyOpenChange?: (open: boolean) => void;
  onOpenAttendance?: () => void;
  isEmployed?: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canCreate = isEmployed && permissions.includes("leave.create");
  const canApproveLeave = permissions.includes("leave.approve");
  const canApproveAttendance = permissions.includes("attendance.approve");
  const canApprove = canApproveLeave || canApproveAttendance;
  const showApprovals = mode === "approvals" || mode === "inbox";
  const showRegularizations = mode === "approvals" || mode === "regularization";
  const showLeave = mode === "leave" || mode === "request";
  const showRequests = mode === "leave" || mode === "requests";
  const showHero = mode === "approvals" || mode === "leave";
  const showInlineApply = mode === "leave";
  const canAdjust =
    permissions.includes("leave.adjust") &&
    (mode === "leave" || mode === "adjust" || mode === "team");
  const canExport = permissions.includes("leave.export") && mode === "leave";
  const [loading, setLoading] = useState(true);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [pending, setPending] = useState<LeaveRequest[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const setApplyModal = (open: boolean) => {
    setModalOpen(open);
    onApplyOpenChange?.(open);
  };
  const [form, setForm] = useState<RequestForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [searchParams] = useSearchParams();
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [pendingRegs, setPendingRegs] = useState<AttendanceRegularization[]>([]);
  const [directory, setDirectory] = useState<PeopleDirectory | null>(null);
  const [historyFilters, setHistoryFilters] = useState({
    status: "",
    leaveTypeId: "",
    from: "",
    to: "",
  });
  const [teamMonth, setTeamMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [teamRequests, setTeamRequests] = useState<LeaveRequest[]>([]);
  const [approvalPane, setApprovalPane] = useState<"leave" | "regularization">(
    permissions.includes("leave.approve") ? "leave" : "regularization",
  );
  const [approvalQuery, setApprovalQuery] = useState("");
  const [approvalTypeId, setApprovalTypeId] = useState("");
  const [approvalPage, setApprovalPage] = useState(1);
  const [leavePane, setLeavePane] = useState<"calendar" | "balances">("calendar");
  const [leaveView, setLeaveView] = useState<"month" | "week" | "list">("month");
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const canViewTeam = permissions.includes("leave.view") && (mode === "leave" || mode === "team");
  const [adjustForm, setAdjustForm] = useState({
    membershipId: "",
    leaveTypeId: "",
    amount: "",
    note: "",
  });
  const [adjustSaving, setAdjustSaving] = useState(false);
  const load = useCallback(async () => {
    const historyParams = new URLSearchParams({ mine: "true" });
    if (historyFilters.status) historyParams.set("status", historyFilters.status);
    if (historyFilters.leaveTypeId) historyParams.set("leaveTypeId", historyFilters.leaveTypeId);
    if (historyFilters.from) historyParams.set("from", historyFilters.from);
    if (historyFilters.to) historyParams.set("to", historyFilters.to);

    const [year, month] = teamMonth.split("-").map(Number);
    const monthStart = `${teamMonth}-01`;
    const monthEndDate = new Date(Date.UTC(year!, month!, 0));
    const monthEnd = monthEndDate.toISOString().slice(0, 10);

    const [reqBody, balBody, typesBody, pendingCombined, optionsBody, teamBody] = await Promise.all(
      [
        api<{ success: true; data: LeaveRequest[] }>(
          `/api/org/leave/requests?${historyParams}`,
        ).catch((err) => {
          if (mode === "adjust" || mode === "team")
            return { success: true as const, data: [] as LeaveRequest[] };
          throw err;
        }),
        api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances").catch((err) => {
          if (mode === "adjust" || mode === "team")
            return { success: true as const, data: [] as LeaveBalance[] };
          throw err;
        }),
        api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types").catch((err) => {
          if (mode === "team") return { success: true as const, data: [] as LeaveType[] };
          throw err;
        }),
        canApprove
          ? api<{
              success: true;
              data: { leave: LeaveRequest[]; regularizations: AttendanceRegularization[] };
            }>("/api/org/approvals/pending")
          : Promise.resolve({
              success: true as const,
              data: {
                leave: [] as LeaveRequest[],
                regularizations: [] as AttendanceRegularization[],
              },
            }),
        canAdjust
          ? api<{ success: true; data: PeopleDirectory }>("/api/org/employees?perPage=100")
          : Promise.resolve({ success: true as const, data: null as PeopleDirectory | null }),
        canViewTeam
          ? api<{ success: true; data: LeaveRequest[] }>(
              `/api/org/leave/requests?from=${monthStart}&to=${monthEnd}&status=approved`,
            ).catch(() => ({ success: true as const, data: [] as LeaveRequest[] }))
          : Promise.resolve({ success: true as const, data: [] as LeaveRequest[] }),
      ],
    );
    setRequests(reqBody.data);
    setBalances(balBody.data);
    setLeaveTypes(typesBody.data.filter((row) => row.status === "active"));
    setPending(pendingCombined.data.leave);
    setPendingRegs(pendingCombined.data.regularizations);
    if (optionsBody.data) setDirectory(optionsBody.data);
    setTeamRequests(teamBody.data);
  }, [canApprove, canAdjust, canViewTeam, historyFilters, mode, teamMonth]);

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load leave."))
      .finally(() => setLoading(false));
  }, [load, showError]);

  useEffect(() => {
    if (!canCreate || loading) return;
    if (searchParams.get("action") === "request") {
      setForm(emptyForm());
      setApplyModal(true);
    }
    if (searchParams.get("focus") === "requests") {
      window.requestAnimationFrame(() => {
        document
          .getElementById("my-leave-requests")
          ?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, [canCreate, loading, searchParams]);

  useEffect(() => {
    if (applyOpen === undefined) return;
    if (applyOpen) {
      setForm(emptyForm());
      setModalOpen(true);
    } else {
      setModalOpen(false);
    }
  }, [applyOpen]);

  const submitRequest = async () => {
    if (!form.leaveTypeId || !form.startDate || !form.endDate) {
      showError("Leave type and dates are required.");
      return;
    }
    setSaving(true);
    try {
      await api("/api/org/leave/requests", {
        method: "POST",
        body: JSON.stringify({
          leaveTypeId: form.leaveTypeId,
          startDate: form.startDate,
          endDate: form.endDate,
          startHalfDay: form.startHalfDay || null,
          endHalfDay: form.endHalfDay || null,
          reason: form.reason.trim() || null,
        }),
      });
      setApplyModal(false);
      setForm(emptyForm());
      showSuccess("Leave request submitted.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit leave request.");
    } finally {
      setSaving(false);
    }
  };

  const decide = async (id: string, action: "approve" | "reject") => {
    let decisionNote: string | null = null;
    if (action === "reject") {
      const reason = window.prompt("Reason for rejection (required):");
      if (reason === null) return;
      const trimmed = reason.trim();
      if (!trimmed) {
        showError("A reason is required when rejecting leave.");
        return;
      }
      decisionNote = trimmed;
    }
    try {
      await api(`/api/org/leave/requests/${id}/${action}`, {
        method: "POST",
        body: JSON.stringify(decisionNote ? { decisionNote } : {}),
      });
      showSuccess(action === "approve" ? "Leave approved." : "Leave rejected.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : `Could not ${action} leave.`);
    }
  };

  const decideReg = async (id: string, decision: "approve" | "reject") => {
    let decisionNote: string | null = null;
    if (decision === "reject") {
      const reason = window.prompt("Reason for rejection (required):");
      if (reason === null) return;
      const trimmed = reason.trim();
      if (!trimmed) {
        showError("A reason is required when rejecting.");
        return;
      }
      decisionNote = trimmed;
    }
    try {
      await api(`/api/org/attendance/regularizations/${id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision, decisionNote }),
      });
      showSuccess(decision === "approve" ? "Regularization approved." : "Regularization rejected.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not decide regularization.");
    }
  };

  const submitAdjust = async () => {
    if (
      !adjustForm.membershipId ||
      !adjustForm.leaveTypeId ||
      !adjustForm.amount.trim() ||
      !adjustForm.note.trim()
    ) {
      showError("Employee, leave type, amount, and note are required.");
      return;
    }
    setAdjustSaving(true);
    try {
      await api("/api/org/leave/balances/adjust", {
        method: "POST",
        body: JSON.stringify({
          membershipId: adjustForm.membershipId,
          leaveTypeId: adjustForm.leaveTypeId,
          amount: adjustForm.amount.trim(),
          note: adjustForm.note.trim(),
        }),
      });
      showSuccess("Balance adjusted.");
      setAdjustForm({ membershipId: "", leaveTypeId: "", amount: "", note: "" });
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not adjust balance.");
    } finally {
      setAdjustSaving(false);
    }
  };

  const cancel = async () => {
    if (!pendingCancelId || cancelling) {
      return;
    }
    const id = pendingCancelId;
    setCancelling(true);
    try {
      await api(`/api/org/leave/requests/${id}/cancel`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Leave request cancelled.");
      setPendingCancelId(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel leave.");
    } finally {
      setCancelling(false);
    }
  };

  const exportCsv = async () => {
    // Export matches the visible team calendar month (not My-requests filters).
    const [year, month] = teamMonth.split("-").map(Number);
    const monthStart = `${teamMonth}-01`;
    const monthEndDate = new Date(Date.UTC(year!, month!, 0));
    const monthEnd = monthEndDate.toISOString().slice(0, 10);
    const params = new URLSearchParams({
      status: "approved",
      from: monthStart,
      to: monthEnd,
    });
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const organizationId = localStorage.getItem("hrms_org");
    if (organizationId) headers.set("x-organization-id", organizationId);
    try {
      const response = await fetch(`/api/org/leave/export?${params}`, { headers });
      if (!response.ok) throw new Error("Export failed.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `leave-export-${teamMonth}.csv`;
      anchor.click();
      URL.revokeObjectURL(url);
      showSuccess("Leave export downloaded.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const approvalQueryNorm = approvalQuery.trim().toLowerCase();
  const filteredPending = pending.filter((row) => {
    const haystack =
      `${row.membership?.name ?? ""} ${row.leaveType?.name ?? ""} ${row.reason ?? ""}`.toLowerCase();
    const matchesQuery = !approvalQueryNorm || haystack.includes(approvalQueryNorm);
    const matchesType = !approvalTypeId || row.leaveTypeId === approvalTypeId;
    return matchesQuery && matchesType;
  });
  const filteredRegs = pendingRegs.filter((row) => {
    const haystack = `${row.membership?.name ?? ""} ${row.reason}`.toLowerCase();
    return !approvalQueryNorm || haystack.includes(approvalQueryNorm);
  });
  const approvalSource = approvalPane === "leave" ? filteredPending : filteredRegs;
  const approvalPageSize = 8;
  const approvalPages = Math.max(1, Math.ceil(approvalSource.length / approvalPageSize));
  const approvalPageSafe = Math.min(approvalPage, approvalPages);
  const approvalStart = (approvalPageSafe - 1) * approvalPageSize;
  const calendarDays = monthCells(teamMonth);
  const weekAnchor =
    selectedDay && selectedDay.startsWith(teamMonth) ? selectedDay : `${teamMonth}-01`;
  const weekStart = parseDateKey(weekAnchor);
  weekStart.setDate(weekStart.getDate() - weekStart.getDay());
  const weekDays = Array.from({ length: 7 }, (_, index) => {
    const cursor = new Date(weekStart);
    cursor.setDate(weekStart.getDate() + index);
    return dateKey(cursor);
  });
  const selectedLeaves = selectedDay
    ? teamRequests.filter((row) => coversDay(row, selectedDay))
    : [];
  const legendTypes = useMemo(() => {
    const seen = new Map<string, { name: string; code: string }>();
    for (const row of teamRequests) {
      const name = row.leaveType?.name ?? "Leave";
      const code = row.leaveType?.code ?? "";
      seen.set(row.leaveTypeId, { name, code });
    }
    return [...seen.values()];
  }, [teamRequests]);

  if (loading) {
    return <LoadingMark label="Loading leave" />;
  }

  return (
    <div className="org-stack org-stack-compact">
      {showHero ? (
        <header className="la-page-head">
          <div>
            <h1>{showApprovals ? "Approvals" : "Leave"}</h1>
            <p className="lede">
              {showApprovals
                ? "Review pending leave requests and attendance regularizations."
                : "Submit time off requests, check balances, and track your leave."}
            </p>
          </div>
          {!showApprovals && onOpenAttendance ? (
            <div className="la-page-head-actions">
              <div className="la-segment" role="tablist" aria-label="Attendance or Leave">
                <button
                  type="button"
                  className="la-segment-btn"
                  role="tab"
                  onClick={() => onOpenAttendance()}
                >
                  Attendance
                </button>
                <button type="button" className="la-segment-btn is-active" role="tab" aria-selected>
                  Leave
                </button>
              </div>
            </div>
          ) : null}
        </header>
      ) : null}

      {showLeave || mode === "adjust" ? (
        <>
          {showLeave ? (
            <section
              className={`card card-compact${mode === "request" ? " leave-balances-card" : ""}`}
            >
              <div className="section-head">
                <div className="section-head-copy">
                  <h2>{mode === "request" ? "Leaves Available" : "Balances"}</h2>
                </div>
                {canCreate && showInlineApply ? (
                  <div className="section-head-actions">
                    <Button
                      type="button"
                      onClick={() => {
                        setForm(emptyForm());
                        setApplyModal(true);
                      }}
                    >
                      + Apply for Leave
                    </Button>
                  </div>
                ) : null}
              </div>
              {balances.length ? (
                <div
                  className={`data-table-wrap${mode === "request" ? " leave-balances-table-wrap" : ""}`}
                >
                  <table
                    className={`data-table${mode === "request" ? " leave-balances-table" : ""}`}
                  >
                    <thead>
                      <tr>
                        <th>Leave Type</th>
                        <th>Code</th>
                        <th>Allotted</th>
                        <th>Used</th>
                        <th>Pending</th>
                        <th>Available</th>
                        <th>Balance</th>
                      </tr>
                    </thead>
                    <tbody>
                      {balances.map((row) => (
                        <tr key={row.leaveTypeId}>
                          <td className="is-strong">{row.leaveTypeName}</td>
                          <td>{row.leaveTypeCode}</td>
                          <td>
                            {row.annualAllowance !== null && row.annualAllowance !== undefined
                              ? `${row.annualAllowance}`
                              : "—"}
                          </td>
                          <td>{row.used ?? "—"}</td>
                          <td>{row.pending ?? "—"}</td>
                          <td>{row.available ?? row.balance}</td>
                          <td>{row.balance}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted">No leave types configured yet.</p>
              )}
            </section>
          ) : null}

          {canAdjust ? (
            <section className="card card-compact">
              <h2>Adjust balance</h2>
              <div className="grid-2">
                <label>
                  Employee
                  <select
                    value={adjustForm.membershipId}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, membershipId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {(directory?.members ?? []).map((m) => (
                      <option key={m.membershipId ?? m.id} value={m.membershipId ?? m.id}>
                        {[m.firstName, m.lastName].filter(Boolean).join(" ") || m.email}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Leave type
                  <select
                    value={adjustForm.leaveTypeId}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, leaveTypeId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {leaveTypes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Amount (days)
                  <input
                    value={adjustForm.amount}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, amount: e.target.value }))}
                    placeholder="e.g. 1.0 or -0.5"
                  />
                </label>
                <label>
                  Note
                  <input
                    value={adjustForm.note}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, note: e.target.value }))}
                    required
                  />
                </label>
              </div>
              <Button type="button" disabled={adjustSaving} onClick={() => void submitAdjust()}>
                {adjustSaving ? "Saving…" : "Apply adjustment"}
              </Button>
            </section>
          ) : null}
        </>
      ) : null}

      {showApprovals && canApprove ? (
        <section className="la-panel">
          <div className="la-switch" role="tablist" aria-label="Approval type">
            {canApproveLeave ? (
              <button
                type="button"
                role="tab"
                aria-selected={approvalPane === "leave"}
                className={`la-switch-btn${approvalPane === "leave" ? " is-active" : ""}`}
                onClick={() => {
                  setApprovalPane("leave");
                  setApprovalPage(1);
                }}
              >
                Leave Requests ({pending.length})
              </button>
            ) : null}
            {canApproveAttendance ? (
              <button
                type="button"
                role="tab"
                aria-selected={approvalPane === "regularization"}
                className={`la-switch-btn${approvalPane === "regularization" ? " is-active" : ""}`}
                onClick={() => {
                  setApprovalPane("regularization");
                  setApprovalPage(1);
                }}
              >
                Attendance Regularization ({pendingRegs.length})
              </button>
            ) : null}
          </div>
          <div className="la-filterbar">
            <label className="la-search">
              <span className="sr-only">Search approvals</span>
              <input
                value={approvalQuery}
                placeholder="Search employee or reason"
                onChange={(event) => {
                  setApprovalQuery(event.target.value);
                  setApprovalPage(1);
                }}
              />
            </label>
            {approvalPane === "leave" ? (
              <label className="la-select">
                <span className="sr-only">Leave type</span>
                <select
                  value={approvalTypeId}
                  onChange={(event) => {
                    setApprovalTypeId(event.target.value);
                    setApprovalPage(1);
                  }}
                >
                  <option value="">All leave types</option>
                  {leaveTypes.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
          </div>
          {approvalPane === "leave" && canApproveLeave ? (
            filteredPending.length ? (
              <div className="data-table-wrap">
                <table className="data-table la-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Leave type</th>
                      <th>From</th>
                      <th>To</th>
                      <th>Days</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Submitted</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredPending
                      .slice(approvalStart, approvalStart + approvalPageSize)
                      .map((row) => (
                        <tr key={row.id}>
                          <td>
                            <span className="la-person">
                              <strong>{row.membership?.name ?? "—"}</strong>
                              <span>{row.membership?.employeeNumber ?? "—"}</span>
                            </span>
                          </td>
                          <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                          <td>{formatPretty(row.startDate)}</td>
                          <td>{formatPretty(row.endDate)}</td>
                          <td>
                            {row.dayCount}
                            {row.startHalfDay || row.endHalfDay
                              ? ` (${[row.startHalfDay, row.endHalfDay].filter(Boolean).join("/")})`
                              : ""}
                          </td>
                          <td>{row.reason?.trim() || "—"}</td>
                          <td>
                            <span className={`la-status is-${row.status}`}>{row.status}</span>
                          </td>
                          <td>{formatPretty(row.createdAt)}</td>
                          <td>
                            <div className="la-icon-actions">
                              <button
                                type="button"
                                className="la-icon-btn is-approve"
                                aria-label={`Approve leave for ${row.membership?.name ?? "employee"}`}
                                onClick={() => void decide(row.id, "approve")}
                              >
                                <Check size={16} />
                              </button>
                              <button
                                type="button"
                                className="la-icon-btn is-reject"
                                aria-label={`Reject leave for ${row.membership?.name ?? "employee"}`}
                                onClick={() => void decide(row.id, "reject")}
                              >
                                <X size={16} />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted la-empty">No pending leave in your scope.</p>
            )
          ) : null}
          {approvalPane === "regularization" && canApproveAttendance ? (
            filteredRegs.length ? (
              <div className="data-table-wrap">
                <table className="data-table la-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Date</th>
                      <th>Existing</th>
                      <th>Requested</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRegs
                      .slice(approvalStart, approvalStart + approvalPageSize)
                      .map((row) => (
                        <tr key={row.id}>
                          <td>
                            <span className="la-person">
                              <strong>{row.membership?.name ?? "—"}</strong>
                              <span>{row.membership?.employeeNumber ?? "—"}</span>
                            </span>
                          </td>
                          <td>
                            <span className="la-person">
                              <strong>
                                {row.record?.workDate ? formatPretty(row.record.workDate) : "—"}
                              </strong>
                              <span>
                                {row.record?.workDate ? formatWeekday(row.record.workDate) : ""}
                              </span>
                            </span>
                          </td>
                          <td>
                            <span className="la-clocks">
                              <span>In {formatClock(row.record?.checkIn)}</span>
                              <span>Out {formatClock(row.record?.checkOut)}</span>
                            </span>
                          </td>
                          <td>
                            <span className="la-clocks">
                              <span>In {formatClock(row.proposedCheckIn)}</span>
                              <span>Out {formatClock(row.proposedCheckOut)}</span>
                            </span>
                          </td>
                          <td>{row.reason}</td>
                          <td>
                            <span className={`la-status is-${row.status}`}>{row.status}</span>
                          </td>
                          <td>
                            {row.status === "pending" ? (
                              <div className="la-icon-actions">
                                <button
                                  type="button"
                                  className="la-icon-btn is-approve"
                                  aria-label={`Approve regularization for ${row.membership?.name ?? "employee"}`}
                                  onClick={() => void decideReg(row.id, "approve")}
                                >
                                  <Check size={16} />
                                </button>
                                <button
                                  type="button"
                                  className="la-icon-btn is-reject"
                                  aria-label={`Reject regularization for ${row.membership?.name ?? "employee"}`}
                                  onClick={() => void decideReg(row.id, "reject")}
                                >
                                  <X size={16} />
                                </button>
                              </div>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted la-empty">No pending regularizations in your scope.</p>
            )
          ) : null}
          <footer className="la-table-foot">
            <span>
              Showing {approvalSource.length ? approvalStart + 1 : 0}–
              {Math.min(approvalStart + approvalPageSize, approvalSource.length)} of{" "}
              {approvalSource.length}
            </span>
            <div className="la-pager">
              <button
                type="button"
                aria-label="Previous page"
                disabled={approvalPageSafe <= 1}
                onClick={() => setApprovalPage(approvalPageSafe - 1)}
              >
                <ChevronLeft size={14} />
              </button>
              <span>{approvalPageSafe}</span>
              <button
                type="button"
                aria-label="Next page"
                disabled={approvalPageSafe >= approvalPages}
                onClick={() => setApprovalPage(approvalPageSafe + 1)}
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </footer>
        </section>
      ) : null}

      {showRequests && (canCreate || mode === "requests") ? (
        <section className="card card-compact" id="my-leave-requests">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>My requests</h2>
            </div>
          </div>
          <div className="grid-2 filter-grid" style={{ marginBottom: "1rem" }}>
            <label>
              Status
              <select
                value={historyFilters.status}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, status: e.target.value }))}
              >
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </label>
            <label>
              Leave type
              <select
                value={historyFilters.leaveTypeId}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, leaveTypeId: e.target.value }))}
              >
                <option value="">All</option>
                {leaveTypes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              From
              <input
                type="date"
                value={historyFilters.from}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, from: e.target.value }))}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={historyFilters.to}
                onChange={(e) => setHistoryFilters((c) => ({ ...c, to: e.target.value }))}
              />
            </label>
          </div>
          {requests.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Dates</th>
                    <th>Days</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Decision</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {requests.map((row) => {
                    const today = new Date().toISOString().slice(0, 10);
                    const started = row.startDate <= today;
                    const canCancel =
                      (row.status === "pending" || row.status === "approved") &&
                      (!started || permissions.includes("leave.edit"));
                    return (
                      <tr key={row.id}>
                        <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                        <td>
                          {row.startDate}
                          {row.endDate !== row.startDate ? ` → ${row.endDate}` : ""}
                        </td>
                        <td>{row.dayCount}</td>
                        <td className="muted">{row.reason?.trim() || "—"}</td>
                        <td>
                          <span className="status-pill">{row.status}</span>
                        </td>
                        <td className="muted">{row.decisionNote ?? "—"}</td>
                        <td>
                          {canCancel ? (
                            <button
                              type="button"
                              className="text-btn is-danger-text"
                              onClick={() => setPendingCancelId(row.id)}
                            >
                              Cancel
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">You have not submitted any leave requests yet.</p>
          )}
        </section>
      ) : null}

      {canViewTeam ? (
        <section className="la-leave-screen">
          <header className="la-page-head">
            <div>
              <h1>Leave</h1>
              <p className="lede">View and manage team or organization leave schedules.</p>
            </div>
            {canExport ? (
              <Button type="button" variant="ghost" onClick={() => void exportCsv()}>
                Export CSV
              </Button>
            ) : null}
          </header>
          {canAdjust ? (
            <div className="la-switch" role="tablist" aria-label="Leave views">
              <button
                type="button"
                role="tab"
                aria-selected={leavePane === "calendar"}
                className={`la-switch-btn${leavePane === "calendar" ? " is-active" : ""}`}
                onClick={() => setLeavePane("calendar")}
              >
                Leave Calendar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={leavePane === "balances"}
                className={`la-switch-btn${leavePane === "balances" ? " is-active" : ""}`}
                onClick={() => setLeavePane("balances")}
              >
                Balance Adjustments
              </button>
            </div>
          ) : null}
          {leavePane === "balances" && canAdjust ? (
            <section className="la-panel">
              <header className="la-panel-head">
                <h2>Adjust Leave Balance</h2>
                <p>Update an employee&apos;s leave balance manually.</p>
              </header>
              <div className="grid-2">
                <label>
                  Employee
                  <select
                    value={adjustForm.membershipId}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, membershipId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {(directory?.members ?? []).map((m) => (
                      <option key={m.membershipId ?? m.id} value={m.membershipId ?? m.id}>
                        {[m.firstName, m.lastName].filter(Boolean).join(" ") || m.email}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Leave type
                  <select
                    value={adjustForm.leaveTypeId}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, leaveTypeId: e.target.value }))}
                  >
                    <option value="">Select…</option>
                    {leaveTypes.map((row) => (
                      <option key={row.id} value={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Adjustment amount
                  <input
                    value={adjustForm.amount}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, amount: e.target.value }))}
                    placeholder="e.g. 1.0 or -0.5"
                  />
                </label>
                <label>
                  Note
                  <input
                    value={adjustForm.note}
                    onChange={(e) => setAdjustForm((c) => ({ ...c, note: e.target.value }))}
                    required
                  />
                </label>
              </div>
              <Button type="button" disabled={adjustSaving} onClick={() => void submitAdjust()}>
                {adjustSaving ? "Saving…" : "Apply adjustment"}
              </Button>
            </section>
          ) : (
            <div className="la-cal-layout">
              <section className="la-panel la-cal-panel">
                <div className="la-cal-toolbar">
                  <div className="la-cal-nav">
                    <button
                      type="button"
                      aria-label="Previous month"
                      onClick={() => setTeamMonth((current) => shiftMonth(current, -1))}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      aria-label="Next month"
                      onClick={() => setTeamMonth((current) => shiftMonth(current, 1))}
                    >
                      <ChevronRight size={16} />
                    </button>
                    <strong>
                      {parseDateKey(`${teamMonth}-01`).toLocaleDateString("en-GB", {
                        month: "long",
                        year: "numeric",
                      })}
                    </strong>
                    <button
                      type="button"
                      className="la-today"
                      onClick={() => {
                        const today = new Date();
                        setTeamMonth(monthKey(today));
                        setSelectedDay(dateKey(today));
                      }}
                    >
                      Today
                    </button>
                  </div>
                  <div className="la-view-switch" role="tablist" aria-label="Calendar view">
                    {(["month", "week", "list"] as const).map((view) => (
                      <button
                        key={view}
                        type="button"
                        role="tab"
                        aria-selected={leaveView === view}
                        className={leaveView === view ? "is-active" : ""}
                        onClick={() => setLeaveView(view)}
                      >
                        {view[0]!.toUpperCase() + view.slice(1)}
                      </button>
                    ))}
                  </div>
                </div>
                {leaveView === "list" ? (
                  teamRequests.length ? (
                    <div className="data-table-wrap">
                      <table className="data-table la-table">
                        <thead>
                          <tr>
                            <th>Person</th>
                            <th>Type</th>
                            <th>Dates</th>
                            <th>Days</th>
                          </tr>
                        </thead>
                        <tbody>
                          {teamRequests.map((row) => (
                            <tr key={row.id}>
                              <td>{row.membership?.name ?? row.membershipId}</td>
                              <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                              <td>
                                {formatPretty(row.startDate)}
                                {row.endDate !== row.startDate
                                  ? ` – ${formatPretty(row.endDate)}`
                                  : ""}
                              </td>
                              <td>{row.dayCount}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="muted la-empty">No approved team leave in this month.</p>
                  )
                ) : (
                  <div className="la-cal-grid" role="grid" aria-label="Leave calendar">
                    {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((label) => (
                      <div key={label} className="la-cal-dow" role="columnheader">
                        {label}
                      </div>
                    ))}
                    {(leaveView === "week" ? weekDays : calendarDays.map((cell) => cell.key)).map(
                      (day) => {
                        const outside = !day.startsWith(teamMonth);
                        const events = teamRequests.filter((row) => coversDay(row, day));
                        const shown = events.slice(0, 2);
                        return (
                          <button
                            key={day}
                            type="button"
                            role="gridcell"
                            className={`la-cal-day${outside ? " is-outside" : ""}${
                              selectedDay === day ? " is-selected" : ""
                            }`}
                            onClick={() => setSelectedDay(day)}
                          >
                            <span>{parseDateKey(day).getDate()}</span>
                            {shown.map((row) => (
                              <span
                                key={row.id}
                                className={`la-cal-badge is-${leaveTone(
                                  row.leaveType?.name ?? "",
                                  row.leaveType?.code ?? "",
                                )}`}
                              >
                                {row.membership?.name ?? "Leave"}
                              </span>
                            ))}
                            {events.length > shown.length ? (
                              <span className="la-cal-more">+{events.length - shown.length}</span>
                            ) : null}
                          </button>
                        );
                      },
                    )}
                  </div>
                )}
              </section>
              {leaveView !== "list" ? (
                <aside className="la-panel la-cal-side">
                  <p className="la-cal-side-date">
                    {selectedDay ? formatLongDay(selectedDay) : "Select a day"}
                  </p>
                  {selectedDay ? (
                    <p className="la-cal-side-week">{formatWeekday(selectedDay)}</p>
                  ) : null}
                  <p className="la-cal-side-count">
                    <strong>{selectedLeaves.length}</strong>
                    <span>
                      {selectedLeaves.length === 1 ? "Employee on leave" : "Employees on leave"}
                    </span>
                  </p>
                  <ul className="la-cal-people">
                    {selectedLeaves.length ? (
                      selectedLeaves.map((row) => (
                        <li key={row.id}>
                          <span className="la-avatar" aria-hidden>
                            {(row.membership?.name ?? "?").slice(0, 1)}
                          </span>
                          <span>
                            <strong>{row.membership?.name ?? "Employee"}</strong>
                            <span>
                              {row.leaveType?.name ?? "Leave"}
                              {row.reason?.trim() ? ` · ${row.reason.trim()}` : ""}
                            </span>
                          </span>
                        </li>
                      ))
                    ) : (
                      <li className="muted">No approved leave on this day.</li>
                    )}
                  </ul>
                  {legendTypes.length ? (
                    <ul className="la-cal-legend">
                      {legendTypes.map((type) => (
                        <li key={type.code || type.name}>
                          <span className={`la-dot is-${leaveTone(type.name, type.code)}`} />
                          {type.name}
                          {type.code ? ` (${type.code})` : ""}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </aside>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <FormModal
        open={modalOpen}
        title="Request leave"
        description="Choose a leave type and the dates you need off."
        busy={saving}
        submitLabel="Submit request"
        onClose={() => setApplyModal(false)}
        onSubmit={submitRequest}
      >
        <label>
          Leave type
          <select
            value={form.leaveTypeId}
            onChange={(event) =>
              setForm((current) => ({ ...current, leaveTypeId: event.target.value }))
            }
            required
          >
            <option value="">Select…</option>
            {leaveTypes.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name} ({row.code})
              </option>
            ))}
          </select>
        </label>
        <div className="grid-2">
          <label>
            Start date
            <input
              type="date"
              value={form.startDate}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  startDate: event.target.value,
                  endDate: current.endDate || event.target.value,
                }))
              }
              required
            />
          </label>
          <label>
            End date
            <input
              type="date"
              value={form.endDate}
              onChange={(event) =>
                setForm((current) => ({ ...current, endDate: event.target.value }))
              }
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Start half-day
            <select
              value={form.startHalfDay}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  startHalfDay: event.target.value as RequestForm["startHalfDay"],
                }))
              }
            >
              <option value="">Full</option>
              <option value="am">AM</option>
              <option value="pm">PM</option>
            </select>
          </label>
          <label>
            End half-day
            <select
              value={form.endHalfDay}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  endHalfDay: event.target.value as RequestForm["endHalfDay"],
                }))
              }
            >
              <option value="">Full</option>
              <option value="am">AM</option>
              <option value="pm">PM</option>
            </select>
          </label>
        </div>
        <label>
          Reason
          <input
            value={form.reason}
            onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))}
            placeholder="Optional"
          />
        </label>
      </FormModal>
      <ConfirmDialog
        open={Boolean(pendingCancelId)}
        title="Cancel leave request?"
        description="This leave request will be cancelled. You can submit a new one later if needed."
        confirmLabel="Cancel request"
        danger
        busy={cancelling}
        onClose={() => !cancelling && setPendingCancelId(null)}
        onConfirm={() => void cancel()}
      />
    </div>
  );
}
