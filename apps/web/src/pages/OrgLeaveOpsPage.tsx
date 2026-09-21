import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { LeaveBalance, LeaveRequest, LeaveType } from "../lib/types";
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
  mode = "all",
  applyOpen,
  onApplyOpenChange,
}: {
  permissions: string[];
  mode?: "all" | "request" | "requests";
  applyOpen?: boolean;
  onApplyOpenChange?: (open: boolean) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canCreate = permissions.includes("leave.create");
  const canApprove = permissions.includes("leave.approve") && mode === "all";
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
  const load = useCallback(async () => {
    const [reqBody, balBody, typesBody, pendingBody] = await Promise.all([
      api<{ success: true; data: LeaveRequest[] }>("/api/org/leave/requests?mine=true"),
      api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances"),
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
      canApprove
        ? api<{ success: true; data: LeaveRequest[] }>("/api/org/leave/pending-approvals")
        : Promise.resolve({ success: true as const, data: [] as LeaveRequest[] }),
    ]);
    setRequests(reqBody.data);
    setBalances(balBody.data);
    setLeaveTypes(typesBody.data.filter((row) => row.status === "active"));
    setPending(pendingBody.data);
  }, [canApprove]);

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

  if (loading) {
    return <LoadingMark label="Loading leave" />;
  }

  const showBalances = mode === "all" || mode === "request";
  const showRequests = mode === "all" || mode === "requests";
  const showHero = mode === "all";

  return (
    <div className="org-stack org-stack-compact">
      {showHero ? (
        <header className="app-hero">
          <h1>{canApprove ? "Leave Approvals" : "My Leave"}</h1>
          <p className="lede">
            {canApprove
              ? "Review pending approvals, and request or track your own leave."
              : "Submit time off requests and check your balances."}
          </p>
        </header>
      ) : null}

      {showBalances ? (
        <section className="card card-compact leave-balances-card">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>{mode === "request" ? "Leaves Available" : "Balances"}</h2>
            </div>
            {canCreate && mode !== "request" ? (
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
            <div className="data-table-wrap leave-balances-table-wrap">
              <table className="data-table leave-balances-table">
                <thead>
                  <tr>
                    <th>Leave Type</th>
                    <th>Total Leaves</th>
                    <th>Allotted Leaves</th>
                    <th>Leaves Taken</th>
                    <th>Leaves Left</th>
                  </tr>
                </thead>
                <tbody>
                  {balances.map((row) => {
                    const allotted =
                      row.annualAllowance !== null && row.annualAllowance !== undefined
                        ? row.annualAllowance
                        : null;
                    const left = Number.parseFloat(row.balance);
                    const taken =
                      allotted !== null && Number.isFinite(left)
                        ? Math.max(0, allotted - left)
                        : null;
                    return (
                      <tr key={row.leaveTypeId}>
                        <td className="is-strong">{row.leaveTypeName}</td>
                        <td>{allotted ?? "—"}</td>
                        <td>{allotted ?? "—"}</td>
                        <td>{taken !== null ? taken : "—"}</td>
                        <td>{Number.isFinite(left) ? left : row.balance}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No leave types configured yet.</p>
          )}
        </section>
      ) : null}

      {canApprove ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Pending approvals</h2>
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
            <p className="muted">No pending approvals in your scope.</p>
          )}
        </section>
      ) : null}

      {canCreate && showRequests ? (
        <section className="card card-compact" id="my-leave-requests">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>My requests</h2>
            </div>
          </div>
          {requests.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Dates</th>
                    <th>Days</th>
                    <th>Status</th>
                    <th>Decision</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {requests.map((row) => (
                    <tr key={row.id}>
                      <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                      <td>
                        {row.startDate}
                        {row.endDate !== row.startDate ? ` → ${row.endDate}` : ""}
                      </td>
                      <td>{row.dayCount}</td>
                      <td>
                        <span className="status-pill">{row.status}</span>
                      </td>
                      <td className="muted">{row.decisionNote ?? "—"}</td>
                      <td>
                        {row.status === "pending" || row.status === "approved" ? (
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
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">You have not submitted any leave requests yet.</p>
          )}
        </section>
      ) : null}

        <FormModal
        open={modalOpen}
        title="Apply for Leave"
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
