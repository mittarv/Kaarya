import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { filterLeaveTypesByBalances } from "../lib/leave-tracker";
import { isRecordLeaveTargetEligible } from "../lib/record-leave-eligibility";
import type { LeaveBalance, LeaveType } from "../lib/types";
import FormModal from "./FormModal";
import Select from "./Select";

type HalfDay = "" | "am" | "pm";

type RecordForm = {
  membershipId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: HalfDay;
  endHalfDay: HalfDay;
  reason: string;
};

const emptyForm = (): RecordForm => ({
  membershipId: "",
  leaveTypeId: "",
  startDate: "",
  endDate: "",
  startHalfDay: "",
  endHalfDay: "",
  reason: "",
});

const HALF_DAY_OPTIONS = [
  { value: "", label: "Full day" },
  { value: "am", label: "First half (AM)" },
  { value: "pm", label: "Second half (PM)" },
];

type TrackerEmployee = {
  membershipId: string;
  firstName: string | null;
  lastName: string | null;
  employeeNumber: string | null;
  canViewAttendance: boolean;
  canViewLeave: boolean;
  canRecordLeave: boolean;
};

type TrackerRosterPage = {
  success: true;
  data: {
    members: TrackerEmployee[];
    pagination: { page: number; perPage: number; total: number; totalPages: number };
  };
};

const employeesPage = (page: number) =>
  api<TrackerRosterPage>(`/api/org/tracker/record-leave-employees?page=${page}&perPage=100`);

const loadEmployees = async () => {
  const first = await employeesPage(1);
  const pages = [first.data.members];
  const totalPages = first.data.pagination.totalPages;
  const loadPageBatch = async (start: number): Promise<void> => {
    if (start > totalPages) return;
    const batch = await Promise.all(
      Array.from({ length: Math.min(8, totalPages - start + 1) }, (_, index) =>
        employeesPage(start + index),
      ),
    );
    pages.push(...batch.map((body) => body.data.members));
    await loadPageBatch(start + batch.length);
  };
  await loadPageBatch(2);
  return pages.flat().filter((employee) => employee.canRecordLeave);
};

const personLabel = (person: TrackerEmployee) => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ");
  const label = name || person.employeeNumber || "Employee";
  return name && person.employeeNumber ? `${label} (${person.employeeNumber})` : label;
};

export default function RecordLeaveModal({
  open,
  onClose,
  onRecorded,
  initialMembershipId = "",
  initialEmployee,
  initialDate = "",
  lockEmployee = false,
  organizationContextKey = "",
}: {
  open: boolean;
  onClose: () => void;
  onRecorded?: () => void;
  initialMembershipId?: string;
  initialEmployee?: { membershipId: string; label: string };
  initialDate?: string;
  lockEmployee?: boolean;
  organizationContextKey?: string;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<RecordForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [employees, setEmployees] = useState<TrackerEmployee[] | null>(null);
  const [employeeRosterContext, setEmployeeRosterContext] = useState("");
  const [employeeRosterError, setEmployeeRosterError] = useState(false);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);

  const initialEmployeeId = initialEmployee?.membershipId ?? "";
  const initialEmployeeLabel = initialEmployee?.label ?? "";
  const currentEmployees = employeeRosterContext === organizationContextKey ? employees : null;
  const currentEmployeeRosterError =
    employeeRosterContext === organizationContextKey && employeeRosterError;

  useEffect(() => {
    if (!open) return;
    setForm({
      ...emptyForm(),
      membershipId: initialEmployeeId || initialMembershipId,
      startDate: initialDate,
      endDate: initialDate,
    });
    setSubmitError("");
    setBalances(null);
    setEmployeeRosterContext(organizationContextKey);
    setEmployees(null);
    setEmployeeRosterError(false);
    let cancelled = false;
    void Promise.allSettled([
      loadEmployees(),
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
    ]).then(([peopleResult, typesResult]) => {
      if (cancelled) return;
      if (peopleResult.status === "fulfilled") {
        setEmployees(peopleResult.value);
      } else {
        setEmployees(null);
        setEmployeeRosterError(true);
        showError(
          peopleResult.reason instanceof Error
            ? peopleResult.reason.message
            : "Could not load employees.",
        );
      }
      if (typesResult.status === "fulfilled") {
        setLeaveTypes(typesResult.value.data.filter((row) => row.status === "active"));
      } else {
        setLeaveTypes([]);
        showError(
          typesResult.reason instanceof Error
            ? typesResult.reason.message
            : "Could not load leave types.",
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    initialMembershipId,
    initialEmployeeId,
    initialDate,
    organizationContextKey,
    showError,
  ]);

  useEffect(() => {
    if (!form.membershipId) {
      setBalances(null);
      return;
    }
    let cancelled = false;
    void api<{ success: true; data: LeaveBalance[] }>(
      `/api/org/leave/balances?membershipId=${encodeURIComponent(form.membershipId)}`,
    )
      .then((body) => {
        if (!cancelled) setBalances(body.data);
      })
      .catch(() => {
        if (!cancelled) setBalances(null);
      });
    return () => {
      cancelled = true;
    };
  }, [form.membershipId]);

  const employeeOptions = useMemo(() => {
    const base = (currentEmployees ?? []).map((person) => ({
      value: person.membershipId,
      label: personLabel(person),
    }));
    return base;
  }, [currentEmployees]);
  const selectedEmployeeAuthorized = isRecordLeaveTargetEligible(
    form.membershipId,
    currentEmployees,
    currentEmployees === null,
    currentEmployeeRosterError,
  );
  const allowedTypeIds = useMemo(
    () => (balances ? new Set(balances.map((row) => row.leaveTypeId)) : null),
    [balances],
  );
  const availableLeaveTypes = useMemo(
    () => filterLeaveTypesByBalances(leaveTypes, balances),
    [leaveTypes, balances],
  );
  const leaveTypeOptions = useMemo(
    () => availableLeaveTypes.map((row) => ({ value: row.id, label: `${row.name} (${row.code})` })),
    [availableLeaveTypes],
  );

  useEffect(() => {
    if (allowedTypeIds && form.leaveTypeId && !allowedTypeIds.has(form.leaveTypeId)) {
      setForm((current) => ({ ...current, leaveTypeId: "" }));
    }
  }, [allowedTypeIds, form.leaveTypeId]);

  const selectedType = availableLeaveTypes.find((row) => row.id === form.leaveTypeId);
  const selectedBalance = balances?.find((row) => row.leaveTypeId === form.leaveTypeId);
  const availableDays = selectedBalance?.available ?? selectedBalance?.balance;
  const singleDay = Boolean(form.startDate && form.startDate === form.endDate);

  const update = (patch: Partial<RecordForm>) => {
    setSubmitError("");
    setForm((current) => ({ ...current, ...patch }));
  };

  const submit = async () => {
    setSubmitError("");
    if (currentEmployees === null || currentEmployeeRosterError || !selectedEmployeeAuthorized) {
      const msg =
        currentEmployees === null || currentEmployeeRosterError
          ? "Record Leave employee eligibility is not available. Retry after the roster loads."
          : "Select an employee you are authorized to record leave for.";
      setSubmitError(msg);
      showError(msg);
      return;
    }
    if (!form.membershipId || !form.leaveTypeId || !form.startDate || !form.endDate) {
      const msg = "Employee, leave type, and dates are required.";
      setSubmitError(msg);
      showError(msg);
      return;
    }
    if (form.endDate < form.startDate) {
      const msg = "End date cannot be before the start date.";
      setSubmitError(msg);
      showError(msg);
      return;
    }
    setSaving(true);
    try {
      const body = await api<{ success: true; message?: string }>(
        "/api/org/leave/requests/record",
        {
          method: "POST",
          body: JSON.stringify({
            membershipId: form.membershipId,
            leaveTypeId: form.leaveTypeId,
            startDate: form.startDate,
            endDate: form.endDate,
            startHalfDay: form.startHalfDay || null,
            endHalfDay: (singleDay ? form.startHalfDay : form.endHalfDay) || null,
            reason: form.reason.trim() || null,
          }),
        },
      );
      showSuccess(body.message ?? "Leave recorded and approved.");
      onRecorded?.();
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not record leave.";
      setSubmitError(msg);
      showError(msg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open={open && employeeRosterContext === organizationContextKey}
      portal
      className="record-leave-modal"
      title="Record leave"
      busy={saving}
      submitLabel="Record leave"
      submitDisabled={
        currentEmployees === null || currentEmployeeRosterError || !selectedEmployeeAuthorized
      }
      onClose={() => !saving && onClose()}
      onSubmit={submit}
    >
      <label>
        <span className="field-label">
          Employee{" "}
          <span className="req" aria-hidden="true">
            *
          </span>
        </span>
        {lockEmployee ? (
          <input
            type="text"
            className="input"
            value={
              initialEmployeeLabel ||
              employeeOptions.find((o) => o.value === form.membershipId)?.label ||
              form.membershipId
            }
            readOnly
            disabled
            aria-label="Employee"
          />
        ) : (
          <Select
            value={form.membershipId}
            onChange={(membershipId) => update({ membershipId })}
            options={employeeOptions}
            placeholder={
              currentEmployeeRosterError
                ? "Could not load eligible employees"
                : currentEmployees === null
                  ? "Loading eligible employees…"
                  : "Select employee"
            }
            disabled={currentEmployees === null || currentEmployeeRosterError}
            searchable
            required
            menuClassName="record-leave-select-menu"
            aria-label="Employee"
          />
        )}
      </label>
      {currentEmployeeRosterError ? (
        <p className="field-error" role="alert">
          Eligible employees could not be loaded. Close and reopen the form to retry.
        </p>
      ) : currentEmployees !== null && currentEmployees.length === 0 ? (
        <p className="field-help">No employees are available for Record Leave.</p>
      ) : currentEmployees !== null && form.membershipId && !selectedEmployeeAuthorized ? (
        <p className="field-error" role="alert">
          This employee is not eligible for Record Leave in your current access scope.
        </p>
      ) : null}
      <label>
        <span className="field-label">
          Leave type{" "}
          <span className="req" aria-hidden="true">
            *
          </span>
        </span>
        <Select
          value={form.leaveTypeId}
          onChange={(leaveTypeId) => update({ leaveTypeId })}
          options={leaveTypeOptions}
          placeholder="Select leave type"
          required
          menuClassName="record-leave-select-menu"
          aria-label="Leave type"
        />
        {form.membershipId && form.leaveTypeId && availableDays !== undefined ? (
          <span className="field-help">Available balance: {availableDays} days</span>
        ) : form.membershipId && balances !== null && availableLeaveTypes.length === 0 ? (
          <span className="field-help">No leave types are assigned to this employee.</span>
        ) : null}
      </label>
      <div className="grid-2">
        <label>
          <span className="field-label">
            Start date{" "}
            <span className="req" aria-hidden="true">
              *
            </span>
          </span>
          <input
            type="date"
            value={form.startDate}
            onChange={(event) =>
              update({
                startDate: event.target.value,
                endDate:
                  !form.endDate || form.endDate < event.target.value
                    ? event.target.value
                    : form.endDate,
              })
            }
            required
          />
        </label>
        <label>
          <span className="field-label">
            End date{" "}
            <span className="req" aria-hidden="true">
              *
            </span>
          </span>
          <input
            type="date"
            value={form.endDate}
            min={form.startDate || undefined}
            onChange={(event) => update({ endDate: event.target.value })}
            required
          />
        </label>
      </div>
      {selectedType?.halfDayAllowed !== false ? (
        <div className="grid-2">
          <label>
            {singleDay ? "Duration" : "Start day"}
            <Select
              value={form.startHalfDay}
              onChange={(value) => update({ startHalfDay: value as HalfDay })}
              options={HALF_DAY_OPTIONS}
              aria-label={singleDay ? "Duration" : "Start day"}
            />
          </label>
          {singleDay ? null : (
            <label>
              End day
              <Select
                value={form.endHalfDay}
                onChange={(value) => update({ endHalfDay: value as HalfDay })}
                options={HALF_DAY_OPTIONS}
                aria-label="End day"
              />
            </label>
          )}
        </div>
      ) : null}
      <label>
        Reason
        <textarea
          rows={3}
          maxLength={2000}
          value={form.reason}
          onChange={(event) => update({ reason: event.target.value })}
          placeholder="For example: employee was unwell and could not apply in time"
        />
      </label>
      {submitError ? (
        <p className="field-error" role="alert">
          {submitError}
        </p>
      ) : null}
    </FormModal>
  );
}
