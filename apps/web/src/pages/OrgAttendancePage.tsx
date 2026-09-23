import { useCallback, useEffect, useMemo, useState } from "react";
import { api, getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type {
  AttendanceRecord,
  AttendanceRegularization,
  Department,
  ShiftType,
} from "../lib/types";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import OrgMyAttendancePage from "./OrgMyAttendancePage";

type Tab = "team" | "regularizations" | "bulk" | "mine";

type Pagination = {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
};

const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "absent",
  "on_leave",
  "weekly_off",
  "holiday",
  "half_day",
] as const;

export default function OrgAttendancePage({
  permissions,
  isEmployed = true,
  initialTab,
}: {
  permissions: string[];
  isEmployed?: boolean;
  initialTab?: Tab;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canView = permissions.includes("attendance.view");
  const canCorrect = permissions.includes("attendance.correct");
  const canApprove = permissions.includes("attendance.approve");
  const canExport = permissions.includes("attendance.export");

  const [tab, setTab] = useState<Tab>(initialTab ?? (canView ? "team" : "mine"));
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [pendingRegs, setPendingRegs] = useState<AttendanceRegularization[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    perPage: 20,
    total: 0,
    totalPages: 1,
  });
  const [departments, setDepartments] = useState<Department[]>([]);
  const [shifts, setShifts] = useState<ShiftType[]>([]);
  const [filters, setFilters] = useState({
    from: "",
    to: "",
    status: "",
    departmentId: "",
    shiftTypeId: "",
  });

  const [bulkReason, setBulkReason] = useState("");
  const [bulkJson, setBulkJson] = useState("");
  const [bulkSaving, setBulkSaving] = useState(false);

  const [regModal, setRegModal] = useState(false);
  const [regForm, setRegForm] = useState({
    attendanceRecordId: "",
    proposedCheckIn: "",
    proposedCheckOut: "",
    proposedStatus: "",
    reason: "",
  });
  const [regSaving, setRegSaving] = useState(false);

  const loadMeta = useCallback(async () => {
    const [deptBody, shiftBody] = await Promise.all([
      api<{ success: true; data: Department[] }>("/api/org/departments"),
      api<{ success: true; data: ShiftType[] }>("/api/org/policies/shift-types"),
    ]);
    setDepartments(deptBody.data);
    setShifts(shiftBody.data.filter((s) => s.status === "active"));
  }, []);

  const loadTeam = useCallback(
    async (page = 1) => {
      const params = new URLSearchParams({ page: String(page), perPage: "20" });
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      if (filters.status) params.set("status", filters.status);
      if (filters.departmentId) params.set("departmentId", filters.departmentId);
      if (filters.shiftTypeId) params.set("shiftTypeId", filters.shiftTypeId);
      const body = await api<{
        success: true;
        data: AttendanceRecord[];
        pagination: Pagination;
      }>(`/api/org/attendance?${params}`);
      setRecords(body.data);
      setPagination(body.pagination);
    },
    [filters],
  );

  const loadPending = useCallback(async () => {
    if (!canApprove) {
      setPendingRegs([]);
      return;
    }
    const body = await api<{ success: true; data: AttendanceRegularization[] }>(
      "/api/org/attendance/pending-approvals",
    );
    setPendingRegs(body.data);
  }, [canApprove]);

  const load = useCallback(async () => {
    await Promise.all([canView ? loadTeam(1) : Promise.resolve(), loadPending()]);
  }, [canView, loadTeam, loadPending]);

  useEffect(() => {
    if (tab === "mine") {
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadMeta()
      .then(() => load())
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load attendance."))
      .finally(() => setLoading(false));
  }, [load, loadMeta, showError, tab]);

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

  const submitRegularization = async () => {
    if (!regForm.attendanceRecordId || !regForm.reason.trim()) {
      showError("Record and reason are required.");
      return;
    }
    setRegSaving(true);
    try {
      const toIso = (local: string) => (local ? new Date(local).toISOString() : null);
      await api("/api/org/attendance/regularizations", {
        method: "POST",
        body: JSON.stringify({
          attendanceRecordId: regForm.attendanceRecordId,
          proposedCheckIn: toIso(regForm.proposedCheckIn),
          proposedCheckOut: toIso(regForm.proposedCheckOut),
          proposedStatus: regForm.proposedStatus || null,
          reason: regForm.reason.trim(),
        }),
      });
      showSuccess("Regularization requested.");
      setRegModal(false);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit regularization.");
    } finally {
      setRegSaving(false);
    }
  };

  const submitBulk = async () => {
    setBulkSaving(true);
    try {
      const corrections = JSON.parse(bulkJson) as unknown;
      await api("/api/org/attendance/bulk-correct", {
        method: "POST",
        body: JSON.stringify({ reason: bulkReason, corrections }),
      });
      showSuccess("Bulk corrections applied.");
      setBulkJson("");
      setBulkReason("");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not apply bulk corrections.");
    } finally {
      setBulkSaving(false);
    }
  };

  const exportCsv = async () => {
    try {
      const params = new URLSearchParams();
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      if (filters.status) params.set("status", filters.status);
      if (filters.departmentId) params.set("departmentId", filters.departmentId);
      if (filters.shiftTypeId) params.set("shiftTypeId", filters.shiftTypeId);
      const headers: HeadersInit = {};
      const token = getToken();
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch(`/api/org/attendance/export?${params}`, { headers });
      if (!response.ok) throw new Error("Export failed.");
      const blob = await response.blob();
      const anchor = document.createElement("a");
      anchor.href = URL.createObjectURL(blob);
      anchor.download = "attendance-export.csv";
      anchor.click();
      URL.revokeObjectURL(anchor.href);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not export attendance.");
    }
  };

  const tabs = useMemo(() => {
    const next: { id: Tab; label: string }[] = [];
    next.push({ id: "mine", label: "My attendance" });
    if (canView) next.push({ id: "team", label: "Team attendance" });
    if (canApprove) next.push({ id: "regularizations", label: "Regularizations" });
    if (canCorrect) next.push({ id: "bulk", label: "Bulk correct" });
    return next;
  }, [canApprove, canCorrect, canView]);

  if (tab === "mine") {
    return (
      <div className="org-stack org-stack-compact">
        {tabs.length > 1 ? (
          <div className="policy-tabs" role="tablist" aria-label="Attendance views">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={tab === item.id}
                className={`policy-tab${tab === item.id ? " is-active" : ""}`}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        ) : null}
        <OrgMyAttendancePage permissions={permissions} isEmployed={isEmployed} />
      </div>
    );
  }

  if (loading) {
    return <LoadingMark label="Loading attendance" />;
  }

  return (
    <div className="org-stack org-stack-compact">
      <header className="page-head">
        <div>
          <h1>Attendance</h1>
          <p className="lede">Team records, regularizations, and your daily punches.</p>
        </div>
      </header>

      <div className="policy-tabs" role="tablist" aria-label="Attendance views">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`policy-tab${tab === item.id ? " is-active" : ""}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>

      {tab === "team" && canView ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Team attendance</h2>
            </div>
            <div className="section-head-actions row-actions">
              {canExport ? (
                <Button type="button" variant="ghost" onClick={() => void exportCsv()}>
                  Export CSV
                </Button>
              ) : null}
              {canCorrect ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setRegForm({
                      attendanceRecordId: records[0]?.id ?? "",
                      proposedCheckIn: "",
                      proposedCheckOut: "",
                      proposedStatus: "",
                      reason: "",
                    });
                    setRegModal(true);
                  }}
                >
                  Request regularization
                </Button>
              ) : null}
            </div>
          </div>
          <div className="filters-row">
            <label>
              From
              <input
                type="date"
                value={filters.from}
                onChange={(e) => setFilters((c) => ({ ...c, from: e.target.value }))}
              />
            </label>
            <label>
              To
              <input
                type="date"
                value={filters.to}
                onChange={(e) => setFilters((c) => ({ ...c, to: e.target.value }))}
              />
            </label>
            <label>
              Status
              <select
                value={filters.status}
                onChange={(e) => setFilters((c) => ({ ...c, status: e.target.value }))}
              >
                <option value="">All</option>
                {ATTENDANCE_STATUSES.map((status) => (
                  <option key={status} value={status}>
                    {status.replace(/_/g, " ")}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Department
              <select
                value={filters.departmentId}
                onChange={(e) => setFilters((c) => ({ ...c, departmentId: e.target.value }))}
              >
                <option value="">All</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Shift
              <select
                value={filters.shiftTypeId}
                onChange={(e) => setFilters((c) => ({ ...c, shiftTypeId: e.target.value }))}
              >
                <option value="">All</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <Button type="button" onClick={() => void loadTeam(1)}>
              Apply
            </Button>
          </div>
          {records.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Employee</th>
                    <th>Status</th>
                    <th>Check in</th>
                    <th>Check out</th>
                    <th>Source</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((row) => (
                    <tr key={row.id}>
                      <td>{row.workDate}</td>
                      <td>{row.membership?.name ?? row.membershipId}</td>
                      <td>
                        <span className="status-pill">{row.status}</span>
                      </td>
                      <td>
                        {row.checkIn ? new Date(row.checkIn).toLocaleTimeString() : "—"}
                      </td>
                      <td>
                        {row.checkOut ? new Date(row.checkOut).toLocaleTimeString() : "—"}
                      </td>
                      <td>{row.statusSource ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No attendance records in this range.</p>
          )}
          {pagination.totalPages > 1 ? (
            <div className="row-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={pagination.page <= 1}
                onClick={() => void loadTeam(pagination.page - 1)}
              >
                Previous
              </Button>
              <span className="muted">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <Button
                type="button"
                variant="ghost"
                disabled={pagination.page >= pagination.totalPages}
                onClick={() => void loadTeam(pagination.page + 1)}
              >
                Next
              </Button>
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === "regularizations" && canApprove ? (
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
                    <th>Date</th>
                    <th>Employee</th>
                    <th>Reason</th>
                    <th>Proposed</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pendingRegs.map((row) => (
                    <tr key={row.id}>
                      <td>{row.record?.workDate ?? "—"}</td>
                      <td>{row.membership?.name ?? row.membershipId}</td>
                      <td>{row.reason}</td>
                      <td>
                        {[
                          row.proposedStatus,
                          row.proposedCheckIn
                            ? `in ${new Date(row.proposedCheckIn).toLocaleTimeString()}`
                            : null,
                          row.proposedCheckOut
                            ? `out ${new Date(row.proposedCheckOut).toLocaleTimeString()}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
                      <td>
                        <div className="row-actions">
                          <Button type="button" onClick={() => void decideReg(row.id, "approve")}>
                            Approve
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            onClick={() => void decideReg(row.id, "reject")}
                          >
                            Reject
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No pending regularizations.</p>
          )}
        </section>
      ) : null}

      {tab === "bulk" && canCorrect ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Bulk correct</h2>
            </div>
          </div>
          <p className="muted">
            Paste a JSON array of corrections, e.g.{" "}
            <code>
              [{"{"}"recordId":"…","status":"present"{"}"}]
            </code>
          </p>
          <label>
            Reason
            <input value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} required />
          </label>
          <label>
            Corrections (JSON)
            <textarea
              rows={6}
              value={bulkJson}
              onChange={(e) => setBulkJson(e.target.value)}
              placeholder='[{"recordId":"uuid","status":"present"}]'
            />
          </label>
          <Button type="button" disabled={bulkSaving} onClick={() => void submitBulk()}>
            {bulkSaving ? "Saving…" : "Apply corrections"}
          </Button>
        </section>
      ) : null}

      <FormModal
        open={regModal}
        title="Request attendance correction"
        onClose={() => !regSaving && setRegModal(false)}
        onSubmit={() => void submitRegularization()}
        busy={regSaving}
        submitLabel="Submit"
      >
        <label>
          Record
          <select
            value={regForm.attendanceRecordId}
            onChange={(e) => setRegForm((c) => ({ ...c, attendanceRecordId: e.target.value }))}
            required
          >
            <option value="">Select…</option>
            {records.map((row) => (
              <option key={row.id} value={row.id}>
                {row.workDate} ({row.status})
              </option>
            ))}
          </select>
        </label>
        <label>
          Proposed check-in
          <input
            type="datetime-local"
            value={regForm.proposedCheckIn}
            onChange={(e) => setRegForm((c) => ({ ...c, proposedCheckIn: e.target.value }))}
          />
        </label>
        <label>
          Proposed check-out
          <input
            type="datetime-local"
            value={regForm.proposedCheckOut}
            onChange={(e) => setRegForm((c) => ({ ...c, proposedCheckOut: e.target.value }))}
          />
        </label>
        <label>
          Proposed status
          <select
            value={regForm.proposedStatus}
            onChange={(e) => setRegForm((c) => ({ ...c, proposedStatus: e.target.value }))}
          >
            <option value="">Unchanged</option>
            {ATTENDANCE_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status.replace(/_/g, " ")}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reason
          <textarea
            rows={3}
            value={regForm.reason}
            onChange={(e) => setRegForm((c) => ({ ...c, reason: e.target.value }))}
            required
          />
        </label>
      </FormModal>
    </div>
  );
}
