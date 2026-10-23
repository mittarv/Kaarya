import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Info,
  LogIn,
  LogOut,
  Search,
  UserCheck,
  UserX,
} from "lucide-react";
import { api } from "../lib/api";
import { attendanceWorkedMinutes } from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import type {
  AttendanceRecord,
  AttendanceRegularization,
  Department,
  ShiftType,
} from "../lib/types";
import { getToken } from "../lib/api";
import { readStoredOrganizationId } from "../lib/org-routes";
import {
  attendanceStatusLabel,
  describeAttendance,
  formatWorkDate,
  REGULARIZATION_STATUSES,
  REGULARIZATION_WINDOW_DAYS,
} from "../lib/regularization";
import Button from "../ui/Button";
import CsvExportDialog from "../ui/CsvExportDialog";
import FormModal from "../ui/FormModal";
import GuideModal from "../ui/GuideModal";
import LoadingMark from "../ui/LoadingMark";

type Tab = "team" | "regularizations" | "locks";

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
  "on_leave",
  "weekly_off",
  "holiday",
  "half_day",
] as const;

function formatClock(value: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
}

function formatHours(row: AttendanceRecord) {
  const mins = attendanceWorkedMinutes(row);
  if (mins === null) return "—";
  const hours = Math.floor(mins / 60);
  const minutes = mins % 60;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

function statusLabel(status: string) {
  if (status === "half_day") return "Half day";
  if (status === "on_leave") return "Leave";
  if (status === "weekly_off") return "Weekly off";
  if (status === "holiday") return "Holiday";
  return status.replace(/_/g, " ");
}

export default function OrgAttendancePage({
  permissions,
  initialTab,
  onOpenLeave,
  hideSectionTabs = false,
}: {
  permissions: string[];
  isEmployed?: boolean;
  initialTab?: Tab;
  onOpenLeave?: () => void;
  /** @deprecated Personal attendance lives under My Space; kept for call-site compat. */
  opsOnly?: boolean;
  /** Leave & Attendance already shows Payroll Locks as its own tab. */
  hideSectionTabs?: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvBusy, setCsvBusy] = useState(false);
  const canView = permissions.includes("attendance.view");
  const canApprove = permissions.includes("attendance.approve");
  const canExport = permissions.includes("attendance.export");
  const canManageLocks =
    permissions.includes("attendance.payroll_exception") ||
    permissions.includes("leave.payroll_exception") ||
    permissions.includes("payroll.edit") ||
    permissions.includes("policies.configure");

  // Attendance regularization is not in use yet.
  // const defaultTab: Tab =
  //   initialTab ?? (canView ? "team" : canApprove ? "regularizations" : "locks");
  const defaultTab: Tab =
    initialTab && initialTab !== "regularizations" ? initialTab : canView ? "team" : "locks";
  const [tab, setTab] = useState<Tab>(defaultTab);
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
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
  const [dateRangeDraft, setDateRangeDraft] = useState({ from: "", to: "" });
  const [recordQuery, setRecordQuery] = useState("");

  const [lockForm, setLockForm] = useState({
    periodName: "",
    startDate: "",
    endDate: "",
  });
  const [lockSaving, setLockSaving] = useState(false);
  const [unlockTarget, setUnlockTarget] = useState<PayrollLock | null>(null);
  const [unlockReason, setUnlockReason] = useState("");
  const [unlockingId, setUnlockingId] = useState<string | null>(null);
  const [decision, setDecision] = useState<{
    reg: AttendanceRegularization;
    action: "approve" | "reject";
  } | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [guide, setGuide] = useState<"regularizations" | "locks" | null>(null);

  const [regModal, setRegModal] = useState(false);
  const [regForm, setRegForm] = useState({
    attendanceRecordId: "",
    proposedCheckIn: "",
    proposedCheckOut: "",
    proposedStatus: "",
    reason: "",
  });
  const [regSaving, setRegSaving] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<AttendanceRecord | null>(null);

  const loadMeta = useCallback(async () => {
    const [deptBody, shiftBody] = await Promise.all([
      api<{ success: true; data: Department[] }>("/api/org/departments"),
      api<{ success: true; data: ShiftType[] }>("/api/org/policies/shift-types"),
    ]);
    setDepartments(deptBody.data);
    setShifts(shiftBody.data.filter((row) => row.status === "active"));
  }, []);

  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  const loadTeam = useCallback(async (page = 1) => {
    const current = filtersRef.current;
    const params = new URLSearchParams({ page: String(page), perPage: "20" });
    if (current.from) params.set("from", current.from);
    if (current.to) params.set("to", current.to);
    if (current.status) params.set("status", current.status);
    if (current.departmentId) params.set("departmentId", current.departmentId);
    if (current.shiftTypeId) params.set("shiftTypeId", current.shiftTypeId);
    const body = await api<{
      success: true;
      data: AttendanceRecord[];
      pagination: Pagination;
    }>(`/api/org/attendance?${params}`);
    setRecords(body.data);
    setPagination(body.pagination);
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
    await Promise.all([canView ? loadTeam(1) : Promise.resolve(), loadPending(), loadLocks()]);
  }, [canView, loadTeam, loadPending, loadLocks]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void loadMeta()
      .then(() => load())
      .catch((err) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Could not load attendance.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [load, loadMeta, showError]);

  const filterKey = `${filters.from}|${filters.to}|${filters.status}|${filters.departmentId}|${filters.shiftTypeId}`;
  const filtersReady = useRef(false);
  useEffect(() => {
    if (!filtersReady.current) {
      filtersReady.current = true;
      return;
    }
    if (!canView) return;
    let cancelled = false;
    void loadTeam(1).catch((err) => {
      if (!cancelled) {
        showError(err instanceof Error ? err.message : "Could not load attendance.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [filterKey, canView, loadTeam, showError]);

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

  const openUnlock = (row: PayrollLock) => {
    setUnlockReason("");
    setUnlockTarget(row);
  };

  const unlockPeriod = async () => {
    if (!unlockTarget) return;
    const reason = unlockReason.trim();
    if (!reason) {
      showError("An unlock reason is required.");
      return;
    }
    setUnlockingId(unlockTarget.id);
    try {
      await api(`/api/org/attendance/payroll-locks/${unlockTarget.id}`, {
        method: "PATCH",
        body: JSON.stringify({ unlockReason: reason }),
      });
      await loadLocks();
      setUnlockTarget(null);
      showSuccess(`${unlockTarget.periodName} unlocked.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not unlock period.");
    } finally {
      setUnlockingId(null);
    }
  };

  const openDecision = (reg: AttendanceRegularization, action: "approve" | "reject") => {
    setDecisionNote("");
    setDecision({ reg, action });
  };

  const decideReg = async () => {
    if (!decision) return;
    const note = decisionNote.trim();
    if (decision.action === "reject" && !note) {
      showError("Add a reason so the employee knows why it was rejected.");
      return;
    }
    setDecidingId(decision.reg.id);
    try {
      await api(`/api/org/attendance/regularizations/${decision.reg.id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision: decision.action, decisionNote: note || null }),
      });
      await load();
      setDecision(null);
      const who = decision.reg.membership?.name ?? "the employee";
      showSuccess(
        decision.action === "approve"
          ? `Correction approved. Attendance updated for ${who}.`
          : `Correction rejected. ${who} can see your reason.`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not decide regularization.");
    } finally {
      setDecidingId(null);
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

  const exportCsv = async (fileName: string) => {
    setCsvBusy(true);
    const params = new URLSearchParams();
    if (filters.from) params.set("from", filters.from);
    if (filters.to) params.set("to", filters.to);
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const organizationId = readStoredOrganizationId();
    if (organizationId) headers.set("x-organization-id", organizationId);
    try {
      const response = await fetch(`/api/org/attendance/export?${params}`, { headers });
      if (!response.ok) throw new Error("Export failed.");
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = fileName;
      anchor.click();
      URL.revokeObjectURL(url);
      setCsvOpen(false);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setCsvBusy(false);
    }
  };

  const visibleRecords = useMemo(() => {
    const query = recordQuery.trim().toLowerCase();
    if (!query) return records;
    return records.filter((row) => {
      const name = row.membership?.name ?? "";
      const number = row.membership?.employeeNumber ?? "";
      return `${name} ${number}`.toLowerCase().includes(query);
    });
  }, [recordQuery, records]);

  const attendanceStats = useMemo(() => {
    const count = (status: string) => visibleRecords.filter((row) => row.status === status).length;
    return [
      { key: "present", label: "Present", value: count("present"), tone: "green", icon: UserCheck },
      { key: "half", label: "Half Day", value: count("half_day"), tone: "red", icon: UserX },
      {
        key: "leave",
        label: "On Leave",
        value: count("on_leave"),
        tone: "blue",
        icon: CalendarDays,
      },
      { key: "late", label: "Late", value: count("late"), tone: "amber", icon: Clock3 },
      {
        key: "in",
        label: "Not Checked In",
        value: visibleRecords.filter((row) => !row.checkIn && row.status !== "on_leave").length,
        tone: "violet",
        icon: LogIn,
      },
      {
        key: "out",
        label: "Checked Out",
        value: visibleRecords.filter((row) => Boolean(row.checkOut)).length,
        tone: "teal",
        icon: LogOut,
      },
    ];
  }, [visibleRecords]);

  const visibleTabs = useMemo(() => {
    const tabs: Array<{ id: Tab; label: string }> = [];
    if (canView) tabs.push({ id: "team", label: "Team attendance" });
    // Attendance regularization is not in use yet.
    // if (canApprove) tabs.push({ id: "regularizations", label: "Regularizations" });
    if (canManageLocks) tabs.push({ id: "locks", label: "Payroll locks" });
    return tabs;
  }, [canView, canApprove, canManageLocks]);

  if (loading) {
    return <LoadingMark label="Loading attendance" />;
  }

  return (
    <div className="org-stack org-stack-compact">
      {onOpenLeave ? (
        <header className="la-page-head">
          <div className="la-page-head-actions">
            <div className="la-segment" role="tablist" aria-label="Attendance or Leave">
              <button type="button" className="la-segment-btn is-active" role="tab" aria-selected>
                Attendance
              </button>
              <button
                type="button"
                className="la-segment-btn"
                role="tab"
                onClick={() => onOpenLeave()}
              >
                Leave
              </button>
            </div>
          </div>
        </header>
      ) : null}

      {!hideSectionTabs && visibleTabs.length > 1 ? (
        <div className="la-subnav" role="tablist" aria-label="Attendance sections">
          {visibleTabs.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={`la-subnav-btn${tab === item.id ? " is-active" : ""}`}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}

      {tab === "team" && !canView ? (
        <p className="muted">You do not have access to team attendance.</p>
      ) : null}

      {tab === "team" && canView ? (
        <>
          <div className="la-stat-grid">
            {attendanceStats.map((stat) => {
              const Icon = stat.icon;
              return (
                <article key={stat.key} className={`la-stat is-${stat.tone}`}>
                  <span className="la-stat-icon" aria-hidden>
                    <Icon size={18} />
                  </span>
                  <span>
                    <strong>{stat.value}</strong>
                    <span>{stat.label}</span>
                  </span>
                </article>
              );
            })}
          </div>
          <section className="la-panel">
            <div className="la-panel-toolbar">
              <h2>Attendance Records ({pagination.total})</h2>
              <label className="la-search">
                <Search size={14} aria-hidden />
                <span className="sr-only">Search employees</span>
                <input
                  value={recordQuery}
                  placeholder="Search employees..."
                  onChange={(event) => setRecordQuery(event.target.value)}
                />
              </label>
            </div>
            <div className="la-filterbar la-filterbar-fields">
              <label className="la-field">
                <span>From</span>
                <input
                  type="date"
                  value={dateRangeDraft.from}
                  onChange={(e) => setDateRangeDraft((c) => ({ ...c, from: e.target.value }))}
                />
              </label>
              <label className="la-field">
                <span>To</span>
                <input
                  type="date"
                  value={dateRangeDraft.to}
                  onChange={(e) => setDateRangeDraft((c) => ({ ...c, to: e.target.value }))}
                />
              </label>
              <button
                type="button"
                className="att-filter-apply"
                disabled={
                  (dateRangeDraft.from !== "" &&
                    dateRangeDraft.to !== "" &&
                    dateRangeDraft.from > dateRangeDraft.to) ||
                  (dateRangeDraft.from === filters.from && dateRangeDraft.to === filters.to)
                }
                onClick={() =>
                  setFilters((current) => {
                    if (
                      dateRangeDraft.from !== "" &&
                      dateRangeDraft.to !== "" &&
                      dateRangeDraft.from > dateRangeDraft.to
                    )
                      return current;
                    return { ...current, from: dateRangeDraft.from, to: dateRangeDraft.to };
                  })
                }
              >
                Apply dates
              </button>
              <label className="la-field">
                <span className="sr-only">Status</span>
                <select
                  value={filters.status}
                  onChange={(e) => setFilters((c) => ({ ...c, status: e.target.value }))}
                >
                  <option value="">All</option>
                  {ATTENDANCE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="la-field">
                <span className="sr-only">Department</span>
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
              <label className="la-field">
                <span className="sr-only">Shift</span>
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
              {canExport ? (
                <Button type="button" className="la-export-btn" onClick={() => setCsvOpen(true)}>
                  Export CSV
                </Button>
              ) : null}
            </div>
            {visibleRecords.length ? (
              <div className="data-table-wrap">
                <table className="data-table la-table">
                  <thead>
                    <tr>
                      <th>Employee</th>
                      <th>Employee ID</th>
                      <th>Date</th>
                      <th>Check In</th>
                      <th>Check Out</th>
                      <th>Sessions</th>
                      <th>Total Hours</th>
                      <th>Status</th>
                      <th>Shift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRecords.map((row) => (
                      <tr key={row.id}>
                        <td className="is-strong">{row.membership?.name ?? "—"}</td>
                        <td>{row.membership?.employeeNumber ?? "—"}</td>
                        <td>{formatWorkDate(row.workDate)}</td>
                        <td>{formatClock(row.checkIn)}</td>
                        <td>{formatClock(row.checkOut)}</td>
                        <td>
                          {row.segments && row.segments.length > 1 ? (
                            <button
                              type="button"
                              className="text-btn"
                              style={{ fontWeight: 600 }}
                              onClick={() => setSelectedRecord(row)}
                            >
                              {row.segments.length} punches (View)
                            </button>
                          ) : row.checkIn ? (
                            <button
                              type="button"
                              className="text-btn"
                              onClick={() => setSelectedRecord(row)}
                            >
                              1 punch (View)
                            </button>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                        <td>{formatHours(row)}</td>
                        <td>
                          <span className={`la-status is-${row.status}`}>
                            {statusLabel(row.status)}
                          </span>
                        </td>
                        <td>{row.shiftType?.code ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted la-empty">No attendance records in this range.</p>
            )}
            <footer className="la-table-foot">
              <span>
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <div className="la-pager">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={pagination.page <= 1}
                  onClick={() => void loadTeam(pagination.page - 1)}
                >
                  <ChevronLeft size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="Next page"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() => void loadTeam(pagination.page + 1)}
                >
                  <ChevronRight size={16} aria-hidden />
                </button>
              </div>
            </footer>
          </section>
        </>
      ) : null}

      {tab === "regularizations" && canApprove ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2 className="att-info-title">
                Pending regularizations
                <button
                  type="button"
                  className="att-info-btn"
                  aria-label="What are regularizations?"
                  onClick={() => setGuide("regularizations")}
                >
                  <Info size={15} aria-hidden />
                </button>
              </h2>
              <p className="muted">
                Correction requests from employees for missed or wrong check-ins.
              </p>
            </div>
          </div>
          {pendingRegs.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Date</th>
                    <th>Recorded</th>
                    <th>Requested</th>
                    <th>Reason</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pendingRegs.map((row) => (
                    <tr key={row.id}>
                      <td className="is-strong">{row.membership?.name ?? "—"}</td>
                      <td>{formatWorkDate(row.record?.workDate)}</td>
                      <td className="muted">
                        {describeAttendance({
                          status: row.record?.status,
                          checkIn: row.record?.checkIn,
                          checkOut: row.record?.checkOut,
                        })}
                      </td>
                      <td>
                        {describeAttendance({
                          status: row.proposedStatus,
                          checkIn: row.proposedCheckIn,
                          checkOut: row.proposedCheckOut,
                        })}
                      </td>
                      <td className="muted">{row.reason}</td>
                      <td>
                        {decidingId === row.id ? (
                          <span className="muted">Saving…</span>
                        ) : (
                          <div className="row-actions">
                            <button
                              type="button"
                              className="text-btn"
                              disabled={decidingId !== null}
                              onClick={() => openDecision(row, "approve")}
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              className="text-btn is-danger-text"
                              disabled={decidingId !== null}
                              onClick={() => openDecision(row, "reject")}
                            >
                              Reject
                            </button>
                          </div>
                        )}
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

      {tab === "locks" && canManageLocks ? (
        <section className="att-lock-card">
          <div className="att-lock-intro">
            <span className="att-lock-icon" aria-hidden>
              <CalendarDays size={18} />
            </span>
            <div>
              <h2>
                Payroll Period Locks
                <button
                  type="button"
                  className="att-info-btn"
                  aria-label="What are payroll locks?"
                  onClick={() => setGuide("locks")}
                >
                  <Info size={15} aria-hidden />
                </button>
              </h2>
              <p>
                Locked periods prevent leave and attendance changes unless an authorised exception
                applies.
              </p>
            </div>
          </div>
          <div className="att-lock-form">
            <label className="att-lock-name">
              Period name
              <input
                value={lockForm.periodName}
                onChange={(e) => setLockForm((c) => ({ ...c, periodName: e.target.value }))}
                placeholder="e.g. October 2026 Payroll"
              />
            </label>
            <label>
              Start date
              <input
                type="date"
                value={lockForm.startDate}
                onChange={(e) => setLockForm((c) => ({ ...c, startDate: e.target.value }))}
              />
            </label>
            <label>
              End date
              <input
                type="date"
                value={lockForm.endDate}
                onChange={(e) => setLockForm((c) => ({ ...c, endDate: e.target.value }))}
              />
            </label>
            <Button
              type="button"
              className="att-lock-submit"
              disabled={lockSaving}
              onClick={() => void createLock()}
            >
              {lockSaving ? "Locking…" : "Lock Period"}
            </Button>
          </div>
          <h3 className="att-lock-list-title">Locked periods</h3>
          {locks.length ? (
            <div className="data-table-wrap">
              <table className="data-table la-table">
                <thead>
                  <tr>
                    <th>Period name</th>
                    <th>Start date</th>
                    <th>End date</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {locks.map((row) => (
                    <tr key={row.id}>
                      <td className="is-strong">{row.periodName}</td>
                      <td>{formatWorkDate(row.startDate)}</td>
                      <td>{formatWorkDate(row.endDate)}</td>
                      <td>
                        <span className="att-lock-status">
                          <span
                            className={`la-status-pill ${row.locked ? "is-cancelled" : "is-approved"}`}
                          >
                            {row.locked ? "Locked" : "Unlocked"}
                          </span>
                          {row.locked ? (
                            <button
                              type="button"
                              className="text-btn"
                              disabled={unlockingId === row.id}
                              onClick={() => openUnlock(row)}
                            >
                              {unlockingId === row.id ? "Unlocking…" : "Unlock"}
                            </button>
                          ) : row.unlockReason ? (
                            <span className="muted">{row.unlockReason}</span>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No payroll periods locked yet.</p>
          )}
        </section>
      ) : null}

      <FormModal
        open={decision !== null}
        title={decision?.action === "reject" ? "Reject correction" : "Approve correction"}
        description={
          decision?.action === "reject"
            ? "The employee sees your reason next to the request."
            : "The employee's attendance for this day is updated straight away."
        }
        busy={decidingId !== null}
        submitLabel={decision?.action === "reject" ? "Reject" : "Approve"}
        onClose={() => setDecision(null)}
        onSubmit={decideReg}
      >
        {decision ? (
          <dl className="att-decision-summary">
            <div>
              <dt>Employee</dt>
              <dd>{decision.reg.membership?.name ?? "—"}</dd>
            </div>
            <div>
              <dt>Date</dt>
              <dd>{formatWorkDate(decision.reg.record?.workDate)}</dd>
            </div>
            <div>
              <dt>Recorded</dt>
              <dd>
                {describeAttendance({
                  status: decision.reg.record?.status,
                  checkIn: decision.reg.record?.checkIn,
                  checkOut: decision.reg.record?.checkOut,
                })}
              </dd>
            </div>
            <div>
              <dt>Requested</dt>
              <dd>
                {describeAttendance({
                  status: decision.reg.proposedStatus,
                  checkIn: decision.reg.proposedCheckIn,
                  checkOut: decision.reg.proposedCheckOut,
                })}
              </dd>
            </div>
            <div>
              <dt>Reason</dt>
              <dd>{decision.reg.reason}</dd>
            </div>
          </dl>
        ) : null}
        <label>
          {decision?.action === "reject" ? "Reason for rejecting" : "Note for the employee"}
          <textarea
            rows={3}
            value={decisionNote}
            placeholder={decision?.action === "reject" ? "" : "Optional"}
            onChange={(e) => setDecisionNote(e.target.value)}
            required={decision?.action === "reject"}
          />
        </label>
      </FormModal>

      <FormModal
        open={unlockTarget !== null}
        title={`Unlock ${unlockTarget?.periodName ?? "payroll period"}`}
        description={
          unlockTarget
            ? `Leave and attendance between ${formatWorkDate(unlockTarget.startDate)} and ${formatWorkDate(unlockTarget.endDate)} can be changed again. The reason is kept in the audit log.`
            : undefined
        }
        busy={unlockingId !== null}
        submitLabel="Unlock"
        onClose={() => setUnlockTarget(null)}
        onSubmit={unlockPeriod}
      >
        <label>
          Reason for unlocking
          <textarea
            rows={3}
            value={unlockReason}
            onChange={(e) => setUnlockReason(e.target.value)}
            required
          />
        </label>
      </FormModal>

      {guide === "regularizations" ? (
        <GuideModal title="Regularizations" onClose={() => setGuide(null)}>
          <ol className="guide-steps">
            <li>
              <h3>What it is</h3>
              <p>
                A regularization is an employee asking to fix their attendance for a day, for
                example a missed check-in or a wrong check-out time.
              </p>
            </li>
            <li>
              <h3>Who can request</h3>
              <p>
                Employees request it from My Attendance for any working day in the last{" "}
                {REGULARIZATION_WINDOW_DAYS} days. Holidays, weekly offs and approved leave days
                cannot be corrected here.
              </p>
            </li>
            <li>
              <h3>What approving does</h3>
              <p>
                The requested times and status replace what was recorded, and the change is saved in
                the day's correction history. A day with no check-in shows as on leave until it is
                corrected.
              </p>
            </li>
            <li>
              <h3>Rejecting</h3>
              <p>
                Give a reason. The employee sees it next to their request and the day stays as
                recorded.
              </p>
            </li>
          </ol>
        </GuideModal>
      ) : null}

      {guide === "locks" ? (
        <GuideModal title="Payroll locks" onClose={() => setGuide(null)}>
          <ol className="guide-steps">
            <li>
              <h3>What it is</h3>
              <p>
                A payroll lock freezes leave and attendance for a date range once payroll for that
                period has been run, so the numbers payroll used cannot change underneath it.
              </p>
            </li>
            <li>
              <h3>What is blocked</h3>
              <p>
                While a period is locked, nobody can apply, approve or withdraw leave, punch, or
                approve corrections for dates inside it. Only people with a payroll exception
                permission can make changes, and they must give a reason.
              </p>
            </li>
            <li>
              <h3>Unlocking</h3>
              <p>
                Unlock a period if something has to be fixed after payroll. The reason is kept in
                the audit log. Lock it again once the fix is done.
              </p>
            </li>
          </ol>
        </GuideModal>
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
            {records.map((row) => (
              <option key={row.id} value={row.id}>
                {formatWorkDate(row.workDate)} · {attendanceStatusLabel(row.status)}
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
            {REGULARIZATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {attendanceStatusLabel(s)}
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

      <FormModal
        open={Boolean(selectedRecord)}
        className="att-punch-history-modal"
        title={`Punch History: ${selectedRecord?.membership?.name ?? "Employee"} (${selectedRecord?.workDate ?? ""})`}
        description="Detailed record of all check-in and check-out punches for this work day."
        submitLabel="Close"
        onClose={() => setSelectedRecord(null)}
        onSubmit={() => {
          setSelectedRecord(null);
        }}
      >
        <div className="att-punch-history-content">
          <div className="att-punch-summary-grid">
            <article className="card card-compact">
              <span className="muted">Total Day Hours</span>
              <strong>{selectedRecord ? formatHours(selectedRecord) : "—"}</strong>
            </article>
            <article className="card card-compact">
              <span className="muted">Status</span>
              <strong>
                <span className={`la-status is-${selectedRecord?.status}`}>
                  {selectedRecord ? statusLabel(selectedRecord.status) : "—"}
                </span>
              </strong>
            </article>
            <article className="card card-compact">
              <span className="muted">Total Sessions</span>
              <strong>
                {selectedRecord?.segments?.length ?? (selectedRecord?.checkIn ? 1 : 0)}
              </strong>
            </article>
          </div>

          <div className="data-table-wrap att-punch-history-table-wrap">
            <table className="data-table att-punch-history-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Check In</th>
                  <th>Check Out</th>
                  <th>Duration</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {selectedRecord?.segments && selectedRecord.segments.length > 0 ? (
                  selectedRecord.segments.map((seg, idx) => {
                    const start = new Date(seg.checkIn).getTime();
                    const end = seg.checkOut ? new Date(seg.checkOut).getTime() : Date.now();
                    const diffMins = Math.max(0, Math.floor((end - start) / 60000));
                    const hrs = Math.floor(diffMins / 60);
                    const mins = diffMins % 60;
                    const durText = `${hrs}h ${mins}m`;
                    const isOpen = !seg.checkOut;

                    return (
                      <tr key={seg.id || idx}>
                        <td>{idx + 1}</td>
                        <td className="is-strong">{formatClock(seg.checkIn)}</td>
                        <td>{seg.checkOut ? formatClock(seg.checkOut) : "—"}</td>
                        <td>{durText}</td>
                        <td>
                          <span className={`la-status ${isOpen ? "is-pending" : "is-approved"}`}>
                            {isOpen ? "Active now" : "Completed"}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  <tr>
                    <td>1</td>
                    <td className="is-strong">{formatClock(selectedRecord?.checkIn ?? null)}</td>
                    <td>{formatClock(selectedRecord?.checkOut ?? null)}</td>
                    <td>{selectedRecord ? formatHours(selectedRecord) : "—"}</td>
                    <td>
                      <span
                        className={`la-status ${!selectedRecord?.checkOut ? "is-pending" : "is-approved"}`}
                      >
                        {!selectedRecord?.checkOut ? "Active now" : "Completed"}
                      </span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </FormModal>
      <CsvExportDialog
        open={csvOpen}
        defaultName="attendance-export.csv"
        busy={csvBusy}
        onClose={() => setCsvOpen(false)}
        onDownload={(fileName) => void exportCsv(fileName)}
      />
    </div>
  );
}
