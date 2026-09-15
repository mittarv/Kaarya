import { CalendarOff, Clock3 } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { LeaveType, ShiftType } from "../lib/types";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
type Tab = "leave" | "shifts";

type AttachedHolidayCalendar = {
  id: string;
  name: string;
  year: number;
  country: string;
  status: string;
  isDefault: boolean;
  holidays?: Array<{ id: string; name: string; date: string; holidayType: string }>;
};

type LeaveForm = {
  name: string;
  code: string;
  description: string;
  paid: boolean;
  annualAllowance: string;
  carryForward: boolean;
  maxCarryForward: string;
  negativeBalanceAllowed: boolean;
  halfDayAllowed: boolean;
  accrualFrequency: string;
  effectiveOn: string;
};

type ShiftForm = {
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  breakMinutes: string;
  workingDays: number[];
};

const emptyLeave = (): LeaveForm => ({
  name: "",
  code: "",
  description: "",
  paid: true,
  annualAllowance: "12",
  carryForward: false,
  maxCarryForward: "",
  negativeBalanceAllowed: false,
  halfDayAllowed: true,
  accrualFrequency: "",
  effectiveOn: "",
});

const emptyShift = (): ShiftForm => ({
  name: "",
  code: "",
  startTime: "09:00",
  endTime: "18:00",
  breakMinutes: "60",
  workingDays: [1, 2, 3, 4, 5],
});

const WEEKDAYS = [
  { value: 1, label: "Mon" },
  { value: 2, label: "Tue" },
  { value: 3, label: "Wed" },
  { value: 4, label: "Thu" },
  { value: 5, label: "Fri" },
  { value: 6, label: "Sat" },
  { value: 0, label: "Sun" },
];

export default function OrgPoliciesPage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canEdit =
    permissions.includes("leave.edit") || permissions.includes("policies.configure");
  const canEditShifts =
    permissions.includes("attendance.configure") || permissions.includes("policies.configure");
  const [tab, setTab] = useState<Tab>("leave");
  const [loading, setLoading] = useState(true);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [shifts, setShifts] = useState<ShiftType[]>([]);
  const [holidayCalendars, setHolidayCalendars] = useState<AttachedHolidayCalendar[]>([]);
  const [leaveModal, setLeaveModal] = useState(false);
  const [editingLeaveId, setEditingLeaveId] = useState<string | null>(null);
  const [shiftModal, setShiftModal] = useState(false);
  const [leaveForm, setLeaveForm] = useState<LeaveForm>(emptyLeave);
  const [shiftForm, setShiftForm] = useState<ShiftForm>(emptyShift);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    const [leaveBody, shiftBody, calendarBody] = await Promise.all([
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
      api<{ success: true; data: ShiftType[] }>("/api/org/policies/shift-types"),
      api<{ success: true; data: AttachedHolidayCalendar[] }>(
        "/api/org/holiday-calendars?includeHolidays=false",
      ).catch(() => ({ success: true as const, data: [] as AttachedHolidayCalendar[] })),
    ]);
    setLeaveTypes(leaveBody.data);
    setShifts(shiftBody.data);
    setHolidayCalendars(calendarBody.data);
  };

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load policies."))
      .finally(() => setLoading(false));
  }, [showError]);

  const saveLeaveType = async () => {
    if (!leaveForm.name.trim() || !leaveForm.code.trim()) {
      showError("Name and code are required.");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: leaveForm.name.trim(),
        code: leaveForm.code.trim().toUpperCase(),
        description: leaveForm.description.trim() || null,
        paid: leaveForm.paid,
        annualAllowance: Number.parseInt(leaveForm.annualAllowance, 10) || 0,
        carryForward: leaveForm.carryForward,
        maxCarryForward: leaveForm.carryForward
          ? Number.parseInt(leaveForm.maxCarryForward, 10) || null
          : null,
        negativeBalanceAllowed: leaveForm.negativeBalanceAllowed,
        halfDayAllowed: leaveForm.halfDayAllowed,
        accrualFrequency: leaveForm.accrualFrequency || null,
        effectiveOn: leaveForm.effectiveOn || null,
      };
      const body = await api<{ success: true; data: LeaveType }>(
        editingLeaveId
          ? `/api/org/policies/leave-types/${editingLeaveId}`
          : "/api/org/policies/leave-types",
        {
          method: editingLeaveId ? "PATCH" : "POST",
          body: JSON.stringify(payload),
        },
      );
      setLeaveTypes((rows) => {
        const next = editingLeaveId
          ? rows.map((item) => (item.id === editingLeaveId ? body.data : item))
          : [...rows, body.data];
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
      setLeaveModal(false);
      setEditingLeaveId(null);
      setLeaveForm(emptyLeave());
      showSuccess(editingLeaveId ? "Leave type updated." : "Leave type created.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save leave type.");
    } finally {
      setSaving(false);
    }
  };

  const openEditLeave = (row: LeaveType) => {
    setEditingLeaveId(row.id);
    setLeaveForm({
      name: row.name,
      code: row.code,
      description: row.description || "",
      paid: row.paid,
      annualAllowance: String(row.annualAllowance),
      carryForward: row.carryForward,
      maxCarryForward: row.maxCarryForward !== null ? String(row.maxCarryForward) : "",
      negativeBalanceAllowed: row.negativeBalanceAllowed ?? false,
      halfDayAllowed: row.halfDayAllowed ?? true,
      accrualFrequency: row.accrualFrequency || "",
      effectiveOn: row.effectiveOn || "",
    });
    setLeaveModal(true);
  };

  const deleteLeaveType = async (row: LeaveType) => {
    if (
      !window.confirm(
        `Remove leave type "${row.name}"? If it is already used by requests or balances, it will be deactivated instead of deleted.`,
      )
    ) {
      return;
    }
    try {
      const body = await api<{ success: true; message?: string; data?: LeaveType }>(
        `/api/org/policies/leave-types/${row.id}`,
        { method: "DELETE" },
      );
      if (body.data?.status === "inactive") {
        setLeaveTypes((rows) => rows.map((item) => (item.id === row.id ? body.data! : item)));
        showSuccess(body.message || "Leave type deactivated.");
      } else {
        setLeaveTypes((rows) => rows.filter((item) => item.id !== row.id));
        showSuccess(body.message || "Leave type deleted.");
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete leave type.");
    }
  };

  const toggleLeaveStatus = async (row: LeaveType) => {
    const next = row.status === "active" ? "inactive" : "active";
    try {
      const body = await api<{ success: true; data: LeaveType }>(
        `/api/org/policies/leave-types/${row.id}`,
        { method: "PATCH", body: JSON.stringify({ status: next }) },
      );
      setLeaveTypes((rows) => rows.map((item) => (item.id === row.id ? body.data : item)));
      showSuccess(next === "inactive" ? "Leave type deactivated." : "Leave type reactivated.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update leave type.");
    }
  };

  const saveShift = async () => {
    if (!shiftForm.name.trim() || !shiftForm.code.trim()) {
      showError("Name and code are required.");
      return;
    }
    if (!shiftForm.workingDays.length) {
      showError("Select at least one working day.");
      return;
    }
    setSaving(true);
    try {
      const body = await api<{ success: true; data: ShiftType }>("/api/org/policies/shift-types", {
        method: "POST",
        body: JSON.stringify({
          name: shiftForm.name.trim(),
          code: shiftForm.code.trim().toUpperCase(),
          startTime: shiftForm.startTime,
          endTime: shiftForm.endTime,
          workingDays: shiftForm.workingDays,
          breakMinutes: Number.parseInt(shiftForm.breakMinutes, 10) || 0,
        }),
      });
      setShifts((rows) => [...rows, body.data].sort((a, b) => a.name.localeCompare(b.name)));
      setShiftModal(false);
      setShiftForm(emptyShift());
      showSuccess("Shift type created.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not create shift.");
    } finally {
      setSaving(false);
    }
  };

  const toggleShiftStatus = async (row: ShiftType) => {
    const next = row.status === "active" ? "inactive" : "active";
    try {
      const body = await api<{ success: true; data: ShiftType }>(
        `/api/org/policies/shift-types/${row.id}`,
        { method: "PATCH", body: JSON.stringify({ status: next }) },
      );
      setShifts((rows) => rows.map((item) => (item.id === row.id ? body.data : item)));
      showSuccess(next === "inactive" ? "Shift deactivated." : "Shift reactivated.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update shift.");
    }
  };

  const toggleWorkingDay = (day: number) => {
    setShiftForm((current) => ({
      ...current,
      workingDays: current.workingDays.includes(day)
        ? current.workingDays.filter((value) => value !== day)
        : [...current.workingDays, day].sort((a, b) => a - b),
    }));
  };

  if (loading) {
    return <LoadingMark label="Loading policies" />;
  }

  return (
    <div className="org-stack org-stack-compact">
      <header className="app-hero">
        <h1>Attendance &amp; leave policies</h1>
        <p className="lede">
          Leave types and shift types used when people request time off and record attendance.
          Holiday calendars are created in organization Calendar settings and attached to this
          entity.
        </p>
      </header>

      <section className="card card-compact">
        <div className="section-head">
          <div className="section-head-copy">
            <h2>Holiday calendars</h2>
            <p className="muted" style={{ margin: 0 }}>
              Read-only here. Attach calendars from superadmin → Entities → Manage.
            </p>
          </div>
        </div>
        {holidayCalendars.length === 0 ? (
          <p className="lede" style={{ marginBottom: 0 }}>
            No holiday calendars attached to this entity yet.
          </p>
        ) : (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Country</th>
                  <th>Year</th>
                  <th>Status</th>
                  <th>Default</th>
                </tr>
              </thead>
              <tbody>
                {holidayCalendars.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.country}</td>
                    <td>{row.year}</td>
                    <td>{row.status}</td>
                    <td>{row.isDefault ? "Yes" : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="policy-tabs" role="tablist" aria-label="Policy sections">
        {(["leave", "shifts"] as Tab[]).map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={`policy-tab${tab === item ? " is-active" : ""}`}
            onClick={() => setTab(item)}
          >
            {item === "leave" ? "Leave types" : "Shift types"}
          </button>
        ))}
      </div>

      {tab === "leave" ? (
        <section className="card card-compact">
          {leaveTypes.length ? (
            <div className="section-head">
              <div className="section-head-copy">
                <h2>Leave types</h2>
              </div>
              {canEdit ? (
                <div className="section-head-actions">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setLeaveForm(emptyLeave());
                      setEditingLeaveId(null);
                      setLeaveModal(true);
                    }}
                  >
                    Add leave type
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
          {leaveTypes.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Code</th>
                    <th>Paid</th>
                    <th>Allowance</th>
                    <th>Carry forward</th>
                    <th>Status</th>
                    {canEdit ? <th /> : null}
                  </tr>
                </thead>
                <tbody>
                  {leaveTypes.map((row) => (
                    <tr
                      key={row.id}
                      className={row.status !== "active" ? "is-muted-row" : undefined}
                    >
                      <td>{row.name}</td>
                      <td>{row.code}</td>
                      <td>{row.paid ? "Yes" : "No"}</td>
                      <td>{row.annualAllowance} days</td>
                      <td>{row.carryForward ? `Yes (${row.maxCarryForward ?? "—"})` : "No"}</td>
                      <td>
                        <span
                          className={`status-pill${row.status !== "active" ? " is-attention" : ""}`}
                        >
                          {row.status === "active" ? "Active" : "Inactive"}
                        </span>
                      </td>
                      {canEdit ? (
                        <td>
                          <div className="row-actions">
                            <button
                              type="button"
                              className="text-btn"
                              onClick={() => openEditLeave(row)}
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              className="text-btn"
                              onClick={() => void toggleLeaveStatus(row)}
                            >
                              {row.status === "active" ? "Deactivate" : "Reactivate"}
                            </button>
                            <button
                              type="button"
                              className="text-btn is-danger-text"
                              onClick={() => void deleteLeaveType(row)}
                            >
                              Deactivate
                            </button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="struct-empty-panel">
              <CalendarOff size={28} strokeWidth={1.6} aria-hidden />
              <h3>No leave types yet</h3>
              <p>
                Add paid or unpaid leave types with annual allowances to start managing employee
                time off.
              </p>
              {canEdit ? (
                <Button
                  type="button"
                  onClick={() => {
                    setLeaveForm(emptyLeave());
                    setEditingLeaveId(null);
                    setLeaveModal(true);
                  }}
                >
                  Add leave type
                </Button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      {tab === "shifts" ? (
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Shift types</h2>
            </div>
            {canEditShifts && shifts.length ? (
              <div className="section-head-actions">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setShiftForm(emptyShift());
                    setShiftModal(true);
                  }}
                >
                  Add shift
                </Button>
              </div>
            ) : null}
          </div>
          {shifts.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Code</th>
                    <th>Hours</th>
                    <th>Working days</th>
                    <th>Break</th>
                    <th>Status</th>
                    {canEditShifts ? <th /> : null}
                  </tr>
                </thead>
                <tbody>
                  {shifts.map((row) => (
                    <tr
                      key={row.id}
                      className={row.status !== "active" ? "is-muted-row" : undefined}
                    >
                      <td>{row.name}</td>
                      <td>{row.code}</td>
                      <td>
                        {row.startTime} – {row.endTime}
                      </td>
                      <td>{formatWorkingDays(row.workingDays)}</td>
                      <td>{row.breakMinutes} min</td>
                      <td>
                        <span
                          className={`status-pill${row.status !== "active" ? " is-attention" : ""}`}
                        >
                          {row.status === "active" ? "Active" : "Inactive"}
                        </span>
                      </td>
                      {canEditShifts ? (
                        <td>
                          <button
                            type="button"
                            className="text-btn"
                            onClick={() => void toggleShiftStatus(row)}
                          >
                            {row.status === "active" ? "Deactivate" : "Reactivate"}
                          </button>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="struct-empty-panel">
              <Clock3 size={28} strokeWidth={1.6} aria-hidden />
              <h3>No shift types yet</h3>
              <p>Define standard working hours and break times for attendance.</p>
              {canEditShifts ? (
                <Button
                  type="button"
                  onClick={() => {
                    setShiftForm(emptyShift());
                    setShiftModal(true);
                  }}
                >
                  Add shift
                </Button>
              ) : null}
            </div>
          )}
        </section>
      ) : null}

      <FormModal
        open={leaveModal}
        title={editingLeaveId ? "Edit leave type" : "Add leave type"}
        description="Employees will request leave against these types."
        busy={saving}
        submitLabel={editingLeaveId ? "Save leave type" : "Create leave type"}
        onClose={() => setLeaveModal(false)}
        onSubmit={saveLeaveType}
      >
        <div className="grid-2">
          <label>
            Name
            <input
              value={leaveForm.name}
              onChange={(event) =>
                setLeaveForm((current) => ({
                  ...current,
                  name: event.target.value,
                  code: current.code || event.target.value.slice(0, 3).toUpperCase(),
                }))
              }
              placeholder="Sick leave"
              required
            />
          </label>
          <label>
            Code
            <input
              value={leaveForm.code}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, code: event.target.value.toUpperCase() }))
              }
              placeholder="SL"
              required
            />
          </label>
        </div>
        <label>
          Description
          <input
            value={leaveForm.description}
            onChange={(event) =>
              setLeaveForm((current) => ({ ...current, description: event.target.value }))
            }
            placeholder="Optional"
          />
        </label>
        <div className="grid-2">
          <label>
            Annual allowance (days)
            <input
              type="number"
              min={0}
              max={366}
              value={leaveForm.annualAllowance}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, annualAllowance: event.target.value }))
              }
              required
            />
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={leaveForm.paid}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, paid: event.target.checked }))
              }
            />
            Paid leave
          </label>
        </div>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={leaveForm.carryForward}
            onChange={(event) =>
              setLeaveForm((current) => ({ ...current, carryForward: event.target.checked }))
            }
          />
          Allow carry forward to next year
        </label>
        {leaveForm.carryForward ? (
          <label>
            Max carry forward (days)
            <input
              type="number"
              min={0}
              max={366}
              value={leaveForm.maxCarryForward}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, maxCarryForward: event.target.value }))
              }
            />
          </label>
        ) : null}
        <div className="grid-2">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={leaveForm.halfDayAllowed}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, halfDayAllowed: event.target.checked }))
              }
            />
            Allow half-day requests
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={leaveForm.negativeBalanceAllowed}
              onChange={(event) =>
                setLeaveForm((current) => ({
                  ...current,
                  negativeBalanceAllowed: event.target.checked,
                }))
              }
            />
            Allow negative balance
          </label>
        </div>
        <div className="grid-2">
          <label>
            Accrual frequency
            <select
              value={leaveForm.accrualFrequency}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, accrualFrequency: event.target.value }))
              }
            >
              <option value="">None / not set</option>
              <option value="monthly">Monthly</option>
              <option value="quarterly">Quarterly</option>
              <option value="annually">Annually</option>
              <option value="none">None</option>
            </select>
          </label>
          <label>
            Effective on
            <input
              type="date"
              value={leaveForm.effectiveOn}
              onChange={(event) =>
                setLeaveForm((current) => ({ ...current, effectiveOn: event.target.value }))
              }
            />
          </label>
        </div>
      </FormModal>

      <FormModal
        open={shiftModal}
        title="Add shift type"
        description="Standard hours used for attendance rules."
        busy={saving}
        submitLabel="Create shift"
        onClose={() => setShiftModal(false)}
        onSubmit={saveShift}
      >
        <div className="grid-2">
          <label>
            Name
            <input
              value={shiftForm.name}
              onChange={(event) =>
                setShiftForm((current) => ({
                  ...current,
                  name: event.target.value,
                  code: current.code || event.target.value.slice(0, 3).toUpperCase(),
                }))
              }
              placeholder="General shift"
              required
            />
          </label>
          <label>
            Code
            <input
              value={shiftForm.code}
              onChange={(event) =>
                setShiftForm((current) => ({ ...current, code: event.target.value.toUpperCase() }))
              }
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Start time
            <input
              type="time"
              value={shiftForm.startTime}
              onChange={(event) =>
                setShiftForm((current) => ({ ...current, startTime: event.target.value }))
              }
              required
            />
          </label>
          <label>
            End time
            <input
              type="time"
              value={shiftForm.endTime}
              onChange={(event) =>
                setShiftForm((current) => ({ ...current, endTime: event.target.value }))
              }
              required
            />
          </label>
        </div>
        <label>
          Break (minutes)
          <input
            type="number"
            min={0}
            max={480}
            value={shiftForm.breakMinutes}
            onChange={(event) =>
              setShiftForm((current) => ({ ...current, breakMinutes: event.target.value }))
            }
          />
        </label>
        <fieldset className="working-days-fieldset">
          <legend>Working days</legend>
          <div className="working-days-grid">
            {WEEKDAYS.map((day) => (
              <label key={day.value} className="checkbox-row">
                <input
                  type="checkbox"
                  checked={shiftForm.workingDays.includes(day.value)}
                  onChange={() => toggleWorkingDay(day.value)}
                />
                {day.label}
              </label>
            ))}
          </div>
        </fieldset>
      </FormModal>
    </div>
  );
}

const formatWorkingDays = (days: number[]) => {
  const labels = new Map(WEEKDAYS.map((row) => [row.value, row.label]));
  return days
    .slice()
    .sort((a, b) => a - b)
    .map((day) => labels.get(day) || String(day))
    .join(", ");
};
