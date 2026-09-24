import { useCallback, useEffect, useState } from "react";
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

export default function OrgLeaveOpsPage({
  permissions,
  mode = "leave",
  applyOpen,
  onApplyOpenChange,
}: {
  permissions: string[];
  mode?: "approvals" | "leave" | "request" | "requests";
  applyOpen?: boolean;
  onApplyOpenChange?: (open: boolean) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canCreate = permissions.includes("leave.create");
  const canApproveLeave = permissions.includes("leave.approve");
  const canApproveAttendance = permissions.includes("attendance.approve");
  const canApprove = canApproveLeave || canApproveAttendance;
  const showApprovals = mode === "approvals";
  const showLeave = mode === "leave" || mode === "request";
  const showRequests = mode === "leave" || mode === "requests";
  const showHero = mode === "approvals" || mode === "leave";
  const showInlineApply = mode === "leave";
  const canAdjust = permissions.includes("leave.adjust") && mode === "leave";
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
  const canViewTeam = permissions.includes("leave.view") && mode === "leave";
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
        api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests?${historyParams}`),
        api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances"),
        api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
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
  }, [canApprove, canAdjust, canViewTeam, historyFilters, teamMonth]);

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

  if (loading) {
    return <LoadingMark label="Loading leave" />;
  }

  return (
    <div className="org-stack org-stack-compact">
      {showHero ? (
        <header className="app-hero">
          <h1>{showApprovals ? "Approvals" : "Leave"}</h1>
          <p className="lede">
            {showApprovals
              ? "Review pending leave and attendance regularizations."
              : "Submit time off requests, check balances, and track your leave."}
          </p>
        </header>
      ) : null}

      {showLeave ? (
        <>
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
                <table className={`data-table${mode === "request" ? " leave-balances-table" : ""}`}>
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

      {showApprovals && canApproveLeave ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Pending leave</h2>
            </div>
          </div>
          {pending.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Type</th>
                    <th>Dates</th>
                    <th>Days</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pending.map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name ?? "—"}</td>
                      <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                      <td>
                        {row.startDate}
                        {row.endDate !== row.startDate ? ` → ${row.endDate}` : ""}
                        {row.startHalfDay || row.endHalfDay
                          ? ` (${[row.startHalfDay, row.endHalfDay].filter(Boolean).join("/")})`
                          : ""}
                      </td>
                      <td>{row.dayCount}</td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => void decide(row.id, "approve")}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="text-btn is-danger-text"
                            onClick={() => void decide(row.id, "reject")}
                          >
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No pending leave in your scope.</p>
          )}
        </section>
      ) : null}

      {showApprovals && canApproveAttendance ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Pending regularizations</h2>
            </div>
          </div>
          {pendingRegs.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Date</th>
                    <th>Reason</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pendingRegs.map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name ?? "—"}</td>
                      <td>{row.record?.workDate ?? "—"}</td>
                      <td>{row.reason}</td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => void decideReg(row.id, "approve")}
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            className="text-btn is-danger-text"
                            onClick={() => void decideReg(row.id, "reject")}
                          >
                            Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No pending regularizations in your scope.</p>
          )}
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
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Team leave calendar</h2>
              <p className="muted">Approved leave in your access scope for the selected month.</p>
            </div>
            <div className="section-head-actions">
              <label>
                Month
                <input
                  type="month"
                  value={teamMonth}
                  onChange={(e) => setTeamMonth(e.target.value)}
                />
              </label>
              {canExport ? (
                <Button type="button" variant="ghost" onClick={() => void exportCsv()}>
                  Export CSV
                </Button>
              ) : null}
            </div>
          </div>
          {teamRequests.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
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
                        {row.startDate}
                        {row.endDate !== row.startDate ? ` → ${row.endDate}` : ""}
                      </td>
                      <td>{row.dayCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No approved team leave in this month.</p>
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
