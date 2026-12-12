import { useEffect, useMemo, useRef, useState } from "react";
import { Info, SlidersHorizontal } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { adjustAmountIssue } from "../lib/leave";
import { loadCompleteRoster, type RosterPage } from "../lib/adjust-balance-roster";
import type { LeaveBalance, LeaveType } from "../lib/types";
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

type AdjustEmployee = {
  membershipId: string;
  firstName: string | null;
  lastName: string | null;
  employeeNumber: string | null;
};

const employeesPage = async (page: number): Promise<RosterPage<AdjustEmployee>> => {
  const body = await api<{
    success: true;
    data: RosterPage<AdjustEmployee>;
  }>(`/api/org/tracker/adjust-balance-employees?page=${page}&perPage=100`);
  return body.data;
};

const personLabel = (person: AdjustEmployee) => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ") || "Employee";
  return person.employeeNumber ? `${name} (${person.employeeNumber})` : name;
};

export default function AdjustLeaveBalanceModal({
  open,
  onClose,
  onAdjusted,
  initialEmployee,
  organizationContextKey,
}: {
  open: boolean;
  onClose: () => void;
  onAdjusted?: () => void;
  initialEmployee?: { membershipId: string; label: string };
  organizationContextKey: string;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<AdjustForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [employees, setEmployees] = useState<AdjustEmployee[] | null>(null);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [balancesContextKey, setBalancesContextKey] = useState("");
  const [contextDataKey, setContextDataKey] = useState("");
  const rosterSeq = useRef(0);
  const balanceSeq = useRef(0);
  const activeContextRef = useRef(organizationContextKey);
  activeContextRef.current = organizationContextKey;
  const initialEmployeeId = initialEmployee?.membershipId ?? "";

  const currentEmployees = contextDataKey === organizationContextKey ? employees : null;
  const currentLeaveTypes = contextDataKey === organizationContextKey ? leaveTypes : [];
  const balanceContextKey = `${organizationContextKey}|${form.membershipId}`;
  const currentBalances = balancesContextKey === balanceContextKey ? balances : null;

  useEffect(() => {
    const seq = ++rosterSeq.current;
    if (!open) {
      setContextDataKey("");
      setEmployees(null);
      setLeaveTypes([]);
      setBalances(null);
      setBalancesContextKey("");
      setForm(emptyForm());
      return;
    }
    let cancelled = false;
    setContextDataKey(organizationContextKey);
    setForm(emptyForm());
    setEmployees(null);
    setLeaveTypes([]);
    setBalances(null);
    setBalancesContextKey("");
    void loadCompleteRoster(employeesPage, () => !cancelled && seq === rosterSeq.current)
      .then((people) => {
        if (cancelled || seq !== rosterSeq.current) return;
        setEmployees(people);
        setForm((current) => ({
          ...current,
          membershipId:
            initialEmployeeId && people.some((person) => person.membershipId === initialEmployeeId)
              ? initialEmployeeId
              : "",
        }));
      })
      .catch((err) => {
        if (!cancelled && seq === rosterSeq.current) {
          setEmployees(null);
          showError(err instanceof Error ? err.message : "Could not load employees.");
        }
      });
    return () => {
      cancelled = true;
      if (seq === rosterSeq.current) rosterSeq.current += 1;
    };
  }, [open, organizationContextKey, showError, initialEmployeeId]);

  useEffect(() => {
    const seq = ++balanceSeq.current;
    if (!open || !form.membershipId || contextDataKey !== organizationContextKey) {
      setBalances(null);
      setBalancesContextKey("");
      setLeaveTypes([]);
      return;
    }
    let cancelled = false;
    setBalances(null);
    setBalancesContextKey(balanceContextKey);
    setLeaveTypes([]);
    void api<{
      success: true;
      data: { leaveTypes: LeaveType[]; balances: LeaveBalance[] };
    }>(
      `/api/org/tracker/adjust-balance-context?membershipId=${encodeURIComponent(form.membershipId)}`,
    )
      .then((body) => {
        if (
          cancelled ||
          seq !== balanceSeq.current ||
          activeContextRef.current !== organizationContextKey
        )
          return;
        setLeaveTypes(body.data.leaveTypes);
        setBalances(body.data.balances);
      })
      .catch(() => {
        if (
          !cancelled &&
          seq === balanceSeq.current &&
          activeContextRef.current === organizationContextKey
        ) {
          setBalances([]);
          setLeaveTypes([]);
        }
      });
    return () => {
      cancelled = true;
      if (seq === balanceSeq.current) balanceSeq.current += 1;
    };
  }, [open, form.membershipId, contextDataKey, organizationContextKey, balanceContextKey]);

  const employeeOptions = useMemo(
    () =>
      (currentEmployees ?? []).map((person) => ({
        value: person.membershipId,
        label: personLabel(person),
      })),
    [currentEmployees],
  );
  const leaveTypeOptions = useMemo(
    () => currentLeaveTypes.map((row) => ({ value: row.id, label: `${row.name} (${row.code})` })),
    [currentLeaveTypes],
  );
  const selectedBalance = currentBalances?.find((row) => row.leaveTypeId === form.leaveTypeId);
  const selectedType = currentLeaveTypes.find((row) => row.id === form.leaveTypeId);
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
      const submittedContext = organizationContextKey;
      await api("/api/org/leave/balances/adjust", {
        method: "POST",
        body: JSON.stringify({
          membershipId: form.membershipId,
          leaveTypeId: form.leaveTypeId,
          amount: form.amount.trim(),
          note: form.note.trim(),
        }),
      });
      if (activeContextRef.current === submittedContext) {
        showSuccess("Balance adjusted.");
        onAdjusted?.();
        onClose();
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not adjust balance.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormModal
      open={open && contextDataKey === organizationContextKey}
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
          placeholder={currentEmployees === null ? "Loading employees…" : "Select employee"}
          disabled={currentEmployees === null}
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
