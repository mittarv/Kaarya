import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { filterLeaveTypesByBalances } from "../lib/leave-tracker";
import type { LeaveBalance, LeaveType, PeopleDirectory, PersonSummary } from "../lib/types";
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

/** The directory caps a page at 100; walk the pages so large entities can pick anyone. */
const MAX_DIRECTORY_PAGES = 20;

const employeesPage = (page: number) =>
  api<{ success: true; data: PeopleDirectory }>(
    `/api/org/employees?roster=onboarded&perPage=100&page=${page}&sortBy=name&sortOrder=asc`,
  );

const loadEmployees = async () => {
  const first = await employeesPage(1);
  const totalPages = Math.min(first.data.pagination?.totalPages ?? 1, MAX_DIRECTORY_PAGES);
  const rest = await Promise.all(
    Array.from({ length: totalPages - 1 }, (_, index) => employeesPage(index + 2)),
  );
  return [first, ...rest].flatMap((body) => body.data.members);
};

const personLabel = (person: PersonSummary) => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ") || person.email;
  return person.employeeNumber ? `${name} (${person.employeeNumber})` : name;
};

export default function RecordLeaveModal({
  open,
  onClose,
  onRecorded,
  initialMembershipId = "",
  initialEmployee,
  initialDate = "",
  lockEmployee = false,
}: {
  open: boolean;
  onClose: () => void;
  onRecorded?: () => void;
  initialMembershipId?: string;
  initialEmployee?: { membershipId: string; label: string };
  initialDate?: string;
  lockEmployee?: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<RecordForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [employees, setEmployees] = useState<PersonSummary[] | null>(null);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);

  const initialEmployeeId = initialEmployee?.membershipId ?? "";
  const initialEmployeeLabel = initialEmployee?.label ?? "";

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
    let cancelled = false;
    void Promise.allSettled([
      loadEmployees(),
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
    ]).then(([peopleResult, typesResult]) => {
      if (cancelled) return;
      if (peopleResult.status === "fulfilled") {
        setEmployees(peopleResult.value);
      } else {
        setEmployees([]);
        if (!initialEmployeeId) {
          showError(
            peopleResult.reason instanceof Error
              ? peopleResult.reason.message
              : "Could not load employees.",
          );
        }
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
  }, [open, initialMembershipId, initialEmployeeId, initialDate, showError]);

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
    const base = (employees ?? []).map((person) => ({
      value: person.membershipId ?? person.id,
      label: personLabel(person),
    }));
    if (initialEmployeeId && !base.some((o) => o.value === initialEmployeeId)) {
      return [{ value: initialEmployeeId, label: initialEmployeeLabel }, ...base];
    }
    return base;
  }, [employees, initialEmployeeId, initialEmployeeLabel]);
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
      open={open}
      portal
      className="record-leave-modal"
      title="Record leave"
      busy={saving}
      submitLabel="Record leave"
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
              employees === null && !employeeOptions.length
                ? "Loading employees…"
                : "Select employee"
            }
            disabled={employees === null && !employeeOptions.length}
            searchable
            required
            menuClassName="record-leave-select-menu"
            aria-label="Employee"
          />
        )}
      </label>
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
