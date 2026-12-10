import { useEffect, useMemo, useState } from "react";
import { Info, SlidersHorizontal } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { adjustAmountIssue } from "../lib/leave";
import type { LeaveBalance, LeaveType, PeopleDirectory, PersonSummary } from "../lib/types";
import FormModal from "./FormModal";
import Select from "./Select";

type AdjustForm = {
  membershipId: string;
  leaveTypeId: string;
  amount: string;
  note: string;
};

const emptyForm = (): AdjustForm => ({
  membershipId: "",
  leaveTypeId: "",
  amount: "",
  note: "",
});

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

export default function AdjustLeaveBalanceModal({
  open,
  onClose,
  onAdjusted,
}: {
  open: boolean;
  onClose: () => void;
  onAdjusted?: () => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<AdjustForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [employees, setEmployees] = useState<PersonSummary[] | null>(null);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm(emptyForm());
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
  }, [open, showError]);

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
  const leaveTypeOptions = useMemo(
    () => leaveTypes.map((row) => ({ value: row.id, label: `${row.name} (${row.code})` })),
    [leaveTypes],
  );
  const selectedBalance = balances?.find((row) => row.leaveTypeId === form.leaveTypeId);
  const selectedType = leaveTypes.find((row) => row.id === form.leaveTypeId);
  const amountIssue = adjustAmountIssue(form.amount, selectedType, selectedBalance);

  const submit = async () => {
    if (!form.membershipId || !form.leaveTypeId || !form.amount.trim() || !form.note.trim()) {
      showError("Employee, leave type, amount, and note are required.");
      return;
    }
    if (amountIssue) {
      showError(amountIssue);
      return;
    }
    setSaving(true);
    try {
      await api("/api/org/leave/balances/adjust", {
        method: "POST",
        body: JSON.stringify({
          membershipId: form.membershipId,
          leaveTypeId: form.leaveTypeId,
          amount: form.amount.trim(),
          note: form.note.trim(),
        }),
      });
      showSuccess("Balance adjusted.");
      onAdjusted?.();
      onClose();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not adjust balance.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open={open}
      title="Adjust leave balance"
      titleAside={
        <span className="form-modal-hint" tabIndex={0}>
          <Info size={14} aria-hidden />
          <span className="form-modal-hint-pop" role="tooltip">
            Credit or deduct days on an employee&apos;s leave type. Use a positive amount to add
            days and a negative amount to subtract. The employee is not notified.
          </span>
        </span>
      }
      icon={<SlidersHorizontal size={18} aria-hidden />}
      busy={saving}
      submitLabel="Apply adjustment"
      onClose={() => !saving && onClose()}
      onSubmit={submit}
    >
      <label>
        Employee
        <Select
          value={form.membershipId}
          onChange={(membershipId) => setForm((current) => ({ ...current, membershipId }))}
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
          onChange={(leaveTypeId) => setForm((current) => ({ ...current, leaveTypeId }))}
          options={leaveTypeOptions}
          placeholder="Select leave type"
          required
          aria-label="Leave type"
        />
        {form.membershipId && form.leaveTypeId && selectedBalance ? (
          <span className="field-help">
            Current available:{" "}
            {Number(selectedBalance.available ?? selectedBalance.balance).toFixed(1)} days
          </span>
        ) : null}
      </label>
      <label>
        Amount (days)
        <input
          value={form.amount}
          onChange={(event) => setForm((current) => ({ ...current, amount: event.target.value }))}
          placeholder="e.g. 1.0 or -0.5"
          required
          aria-invalid={amountIssue ? true : undefined}
        />
        {amountIssue ? (
          <span className="field-error" role="alert">
            {amountIssue}
          </span>
        ) : (
          <span className="field-help">Positive credits days. Negative deducts days.</span>
        )}
      </label>
      <label>
        Note
        <input
          value={form.note}
          onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))}
          placeholder="Reason for this adjustment"
          required
        />
      </label>
    </FormModal>
  );
}
