import { useEffect, useMemo, useState } from "react";
import { CalendarPlus, Info } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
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
  initialDate = "",
}: {
  open: boolean;
  onClose: () => void;
  onRecorded?: () => void;
  initialMembershipId?: string;
  initialDate?: string;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<RecordForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [employees, setEmployees] = useState<PersonSummary[] | null>(null);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm({
      ...emptyForm(),
      membershipId: initialMembershipId,
      startDate: initialDate,
      endDate: initialDate,
    });
    setBalances(null);
    let cancelled = false;
    void Promise.all([
      loadEmployees(),
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
    ])
      .then(([people, types]) => {
        if (cancelled) return;
        setEmployees(people);
        setLeaveTypes(types.data.filter((row) => row.status === "active"));
      })
      .catch((err) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Could not load employees.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, initialMembershipId, initialDate, showError]);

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
        if (!cancelled) setBalances([]);
      });
    return () => {
      cancelled = true;
    };
  }, [form.membershipId]);

  const employeeOptions = useMemo(
    () =>
      (employees ?? []).map((person) => ({
        value: person.membershipId ?? person.id,
        label: personLabel(person),
      })),
    [employees],
  );
  const allowedTypeIds = useMemo(
    () => (balances ? new Set(balances.map((row) => row.leaveTypeId)) : null),
    [balances],
  );
  const availableLeaveTypes = useMemo(
    () => (allowedTypeIds ? leaveTypes.filter((row) => allowedTypeIds.has(row.id)) : leaveTypes),
    [allowedTypeIds, leaveTypes],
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

  const update = (patch: Partial<RecordForm>) => setForm((current) => ({ ...current, ...patch }));

  const submit = async () => {
    if (!form.membershipId || !form.leaveTypeId || !form.startDate || !form.endDate) {
      showError("Employee, leave type, and dates are required.");
      return;
    }
    if (form.endDate < form.startDate) {
      showError("End date cannot be before the start date.");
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
      showError(err instanceof Error ? err.message : "Could not record leave.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open={open}
      title="Record leave"
      titleAside={
        <span className="form-modal-hint">
          <Info size={14} aria-hidden />
          <span className="form-modal-hint-pop" role="tooltip">
            Add leave on an employee&apos;s behalf, such as leave they missed applying for. It is
            approved immediately and the employee is notified.
          </span>
        </span>
      }
      icon={<CalendarPlus size={18} aria-hidden />}
      busy={saving}
      submitLabel="Record leave"
      onClose={() => !saving && onClose()}
      onSubmit={submit}
    >
      <label>
        Employee
        <Select
          value={form.membershipId}
          onChange={(membershipId) => update({ membershipId })}
          options={employeeOptions}
          placeholder={employees === null ? "Loading employees…" : "Select employee"}
          disabled={employees === null}
          searchable
          required
          aria-label="Employee"
        />
      </label>
      <label>
        Leave type
        <Select
          value={form.leaveTypeId}
          onChange={(leaveTypeId) => update({ leaveTypeId })}
          options={leaveTypeOptions}
          placeholder="Select leave type"
          required
          aria-label="Leave type"
        />
        {form.membershipId && form.leaveTypeId && availableDays !== undefined ? (
          <span className="field-help">Available balance: {availableDays} days</span>
        ) : null}
      </label>
      <div className="grid-2">
        <label>
          Start date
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
          End date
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
    </FormModal>
  );
}
