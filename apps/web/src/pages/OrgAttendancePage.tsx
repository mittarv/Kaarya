import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type {
  AttendanceRecord,
  AttendanceRegularization,
  Department,
  ShiftType,
} from "../lib/types";
import { getToken } from "../lib/api";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";

type Tab = "team" | "regularizations" | "bulk" | "locks" | "mine";

type Pagination = {
  page: number;
  perPage: number;
  total: number;
  totalPages: number;
};

type PayrollLock = {
  id: string;
  periodName: string;
  startDate: string;
  endDate: string;
  locked: boolean;
  lockedAt: string;
  unlockReason: string | null;
  unlockedAt: string | null;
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

export default function OrgAttendancePage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canView = permissions.includes("attendance.view");
  const canCorrect = permissions.includes("attendance.correct");
  const canApprove = permissions.includes("attendance.approve");
  const canExport = permissions.includes("attendance.export");
  const canManageLocks =
    permissions.includes("attendance.payroll_exception") ||
    permissions.includes("leave.payroll_exception") ||
    permissions.includes("payroll.edit") ||
    permissions.includes("policies.configure");

  const defaultTab: Tab = canView ? "team" : "mine";
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [myRecords, setMyRecords] = useState<AttendanceRecord[]>([]);
  const [pendingRegs, setPendingRegs] = useState<AttendanceRegularization[]>([]);
  const [locks, setLocks] = useState<PayrollLock[]>([]);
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
  const [punchBusy, setPunchBusy] = useState(false);
  const [lockForm, setLockForm] = useState({
    periodName: "",
    startDate: "",
    endDate: "",
  });
  const [lockSaving, setLockSaving] = useState(false);
  const [unlockReason, setUnlockReason] = useState("");
  const [unlockingId, setUnlockingId] = useState<string | null>(null);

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
    setShifts(shiftBody.data.filter((row) => row.status === "active"));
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

  const loadMine = useCallback(async () => {
    const body = await api<{ success: true; data: AttendanceRecord[] }>(
      "/api/org/attendance/me?perPage=50",
    );
    setMyRecords(body.data);
  }, []);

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

  const loadLocks = useCallback(async () => {
    if (!canManageLocks) {
      setLocks([]);
      return;
    }
    const body = await api<{ success: true; data: PayrollLock[] }>(
      "/api/org/attendance/payroll-locks",
    );
    setLocks(body.data);
  }, [canManageLocks]);

  const load = useCallback(async () => {
    await Promise.all([
      canView ? loadTeam(1) : Promise.resolve(),
      loadMine(),
      loadPending(),
      loadLocks(),
    ]);
  }, [canView, loadTeam, loadMine, loadPending, loadLocks]);

  useEffect(() => {
    setLoading(true);
    void loadMeta()
      .then(() => load())
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load attendance."))
      .finally(() => setLoading(false));
  }, [load, loadMeta, showError]);

  const createLock = async () => {
    if (!lockForm.periodName.trim() || !lockForm.startDate || !lockForm.endDate) {
      showError("Period name, start date, and end date are required.");
      return;
    }
    setLockSaving(true);
    try {
      await api("/api/org/attendance/payroll-locks", {
        method: "POST",
        body: JSON.stringify({
          periodName: lockForm.periodName.trim(),
          startDate: lockForm.startDate,
          endDate: lockForm.endDate,
        }),
      });
      showSuccess("Payroll period locked.");
      setLockForm({ periodName: "", startDate: "", endDate: "" });
      await loadLocks();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not lock period.");
    } finally {
      setLockSaving(false);
    }
  };

  const unlockPeriod = async (id: string) => {
    const reason = unlockReason.trim() || window.prompt("Unlock reason (required):")?.trim();
    if (!reason) {
      showError("An unlock reason is required.");
      return;
    }
    setUnlockingId(id);
    try {
      await api(`/api/org/attendance/payroll-locks/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ unlockReason: reason }),
      });
      showSuccess("Payroll period unlocked.");
      setUnlockReason("");
      await loadLocks();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not unlock period.");
    } finally {
      setUnlockingId(null);
    }
  };

  const punch = async () => {
    setPunchBusy(true);
    try {
      await api("/api/org/attendance/punch", { method: "POST", body: JSON.stringify({}) });
      showSuccess("Punch recorded.");
      await loadMine();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not record punch.");
    } finally {
      setPunchBusy(false);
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

  const submitRegularization = async () => {
    if (!regForm.attendanceRecordId || !regForm.reason.trim()) {
      showError("Record and reason are required.");
      return;
    }
    setRegSaving(true);
    try {
      await api("/api/org/attendance/regularizations", {
        method: "POST",
        body: JSON.stringify({
          attendanceRecordId: regForm.attendanceRecordId,
          proposedCheckIn: regForm.proposedCheckIn
            ? new Date(regForm.proposedCheckIn).toISOString()
            : null,
          proposedCheckOut: regForm.proposedCheckOut
            ? new Date(regForm.proposedCheckOut).toISOString()
            : null,
          proposedStatus: regForm.proposedStatus || null,
          reason: regForm.reason.trim(),
        }),
      });
      setRegModal(false);
      showSuccess("Regularization submitted.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit regularization.");
    } finally {
      setRegSaving(false);
    }
  };

  const submitBulk = async () => {
    if (!bulkReason.trim()) {
      showError("Reason is required.");
      return;
    }
    let corrections: Array<{ recordId: string; status?: string }>;
    try {
      corrections = JSON.parse(bulkJson) as Array<{ recordId: string; status?: string }>;
      if (!Array.isArray(corrections) || !corrections.length) {
        throw new Error("invalid");
      }
    } catch {
      showError("Corrections must be a non-empty JSON array.");
      return;
    }
    setBulkSaving(true);
    try {
      await api("/api/org/attendance/bulk-correct", {
        method: "POST",
        body: JSON.stringify({ confirm: true, reason: bulkReason.trim(), corrections }),
      });
      showSuccess("Bulk corrections applied.");
      setBulkJson("");
      setBulkReason("");
      await loadTeam(pagination.page);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Bulk correction failed.");
    } finally {
      setBulkSaving(false);
    }
  };

  const exportCsv = async () => {
    const params = new URLSearchParams();
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const organizationId = localStorage.getItem("hrms_org");
    if (organizationId) headers.set("x-organization-id", organizationId);
    try {
      const response = await fetch(`/api/org/attendance/export?${params}`, { headers });
      if (!response.ok) throw new Error("Export failed.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "attendance-export.csv";
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Export failed.");
    }
  };

  const visibleTabs = useMemo(() => {
    const tabs: Array<{ id: Tab; label: string }> = [];
    if (canView) tabs.push({ id: "team", label: "Team attendance" });
    if (canApprove) tabs.push({ id: "regularizations", label: "Regularizations" });
    if (canCorrect) tabs.push({ id: "bulk", label: "Bulk correct" });
    if (canManageLocks) tabs.push({ id: "locks", label: "Payroll locks" });
    tabs.push({ id: "mine", label: "My attendance" });
    return tabs;
  }, [canView, canApprove, canCorrect, canManageLocks]);

  if (loading) {
    return <LoadingMark label="Loading attendance" />;
  }

  return (
    <div className="org-stack org-stack-compact">
      <header className="app-hero">
        <h1>Attendance</h1>
        <p className="lede">Team records, regularizations, and your daily punches.</p>
      </header>

      <div className="policy-tabs" role="tablist" aria-label="Attendance sections">
        {visibleTabs.map((item) => (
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
              <Button type="button" variant="ghost" onClick={() => void loadTeam(1)}>
                Apply filters
              </Button>
              {canExport ? (
                <Button type="button" variant="ghost" onClick={() => void exportCsv()}>
                  Export CSV
                </Button>
              ) : null}
            </div>
          </div>
          <div className="grid-2 filter-grid">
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
                {ATTENDANCE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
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
          </div>
          {records.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Employee</th>
                    <th>Status</th>
                    <th>Source</th>
                    <th>Check in</th>
                    <th>Check out</th>
                    <th>Shift</th>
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
                      <td className="muted">{row.statusSource ?? "—"}</td>
                      <td className="muted">
                        {row.checkIn ? new Date(row.checkIn).toLocaleString() : "—"}
                      </td>
                      <td className="muted">
                        {row.checkOut ? new Date(row.checkOut).toLocaleString() : "—"}
                      </td>
                      <td>{row.shiftType?.code ?? "—"}</td>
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
          <h2>Pending regularizations</h2>
          {pendingRegs.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Date</th>
                    <th>Reason</th>
                    <th>Proposed</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pendingRegs.map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name ?? "—"}</td>
                      <td>{row.record?.workDate ?? "—"}</td>
                      <td>{row.reason}</td>
                      <td className="muted">
                        {[row.proposedStatus, row.proposedCheckIn, row.proposedCheckOut]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </td>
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

      {tab === "bulk" && canCorrect ? (
        <section className="card card-compact">
          <h2>Bulk correct</h2>
          <p className="muted lede">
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

      {tab === "locks" && canManageLocks ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Payroll period locks</h2>
              <p className="muted">
                Locked ranges block leave and attendance writes unless an exception permission is
                used.
              </p>
            </div>
          </div>
          <div className="grid-2" style={{ marginBottom: "1rem" }}>
            <label>
              Period name
              <input
                value={lockForm.periodName}
                onChange={(e) => setLockForm((c) => ({ ...c, periodName: e.target.value }))}
                placeholder="e.g. Sep 2026"
              />
            </label>
            <label>
              Start
              <input
                type="date"
                value={lockForm.startDate}
                onChange={(e) => setLockForm((c) => ({ ...c, startDate: e.target.value }))}
              />
            </label>
            <label>
              End
              <input
                type="date"
                value={lockForm.endDate}
                onChange={(e) => setLockForm((c) => ({ ...c, endDate: e.target.value }))}
              />
            </label>
          </div>
          <Button type="button" disabled={lockSaving} onClick={() => void createLock()}>
            {lockSaving ? "Locking…" : "Lock period"}
          </Button>
          {locks.length ? (
            <div className="data-table-wrap" style={{ marginTop: "1.25rem" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Period</th>
                    <th>Dates</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {locks.map((row) => (
                    <tr key={row.id}>
                      <td className="is-strong">{row.periodName}</td>
                      <td>
                        {row.startDate} → {row.endDate}
                      </td>
                      <td>
                        <span className="status-pill">{row.locked ? "locked" : "unlocked"}</span>
                        {!row.locked && row.unlockReason ? (
                          <span className="muted"> — {row.unlockReason}</span>
                        ) : null}
                      </td>
                      <td>
                        {row.locked ? (
                          <button
                            type="button"
                            className="text-btn"
                            disabled={unlockingId === row.id}
                            onClick={() => void unlockPeriod(row.id)}
                          >
                            {unlockingId === row.id ? "Unlocking…" : "Unlock"}
                          </button>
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
            <p className="muted" style={{ marginTop: "1rem" }}>
              No payroll periods locked yet.
            </p>
          )}
        </section>
      ) : null}

      {tab === "mine" ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>My attendance</h2>
            </div>
            <div className="section-head-actions">
              <Button type="button" disabled={punchBusy} onClick={() => void punch()}>
                {punchBusy ? "Saving…" : "Check in / out"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setRegForm({
                    attendanceRecordId: myRecords[0]?.id ?? "",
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
            </div>
          </div>
          {myRecords.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Source</th>
                    <th>Check in</th>
                    <th>Check out</th>
                  </tr>
                </thead>
                <tbody>
                  {myRecords.map((row) => (
                    <tr key={row.id}>
                      <td>{row.workDate}</td>
                      <td>
                        <span className="status-pill">{row.status}</span>
                      </td>
                      <td className="muted">{row.statusSource ?? "—"}</td>
                      <td className="muted">
                        {row.checkIn ? new Date(row.checkIn).toLocaleString() : "—"}
                      </td>
                      <td className="muted">
                        {row.checkOut ? new Date(row.checkOut).toLocaleString() : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No attendance records yet. Use Check in / out for today.</p>
          )}
        </section>
      ) : null}

      <FormModal
        open={regModal}
        title="Request regularization"
        description="Propose corrected times or status for a day you already have on record."
        busy={regSaving}
        submitLabel="Submit"
        onClose={() => setRegModal(false)}
        onSubmit={submitRegularization}
      >
        <label>
          Attendance record
          <select
            value={regForm.attendanceRecordId}
            onChange={(e) => setRegForm((c) => ({ ...c, attendanceRecordId: e.target.value }))}
            required
          >
            <option value="">Select day…</option>
            {myRecords.map((row) => (
              <option key={row.id} value={row.id}>
                {row.workDate} ({row.status})
              </option>
            ))}
          </select>
        </label>
        <label>
          Proposed status
          <select
            value={regForm.proposedStatus}
            onChange={(e) => setRegForm((c) => ({ ...c, proposedStatus: e.target.value }))}
          >
            <option value="">No change</option>
            {ATTENDANCE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <div className="grid-2">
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
        </div>
        <label>
          Reason
          <input
            value={regForm.reason}
            onChange={(e) => setRegForm((c) => ({ ...c, reason: e.target.value }))}
            required
          />
        </label>
      </FormModal>
    </div>
  );
}
