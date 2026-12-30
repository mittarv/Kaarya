import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useParams, useSearchParams, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Download,
  Ellipsis,
  Gift,
  Info,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Unlock,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { hasPayrollLockAccess } from "../lib/finance-access";
import { orgPath } from "../lib/paths";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  ACTION_LABEL,
  actionsForSelection,
  anniversaryLine,
  describeMonths,
  downloadFromApi,
  earlierDraftMonths,
  formatDays,
  formatMoney,
  formatPayslipMoney,
  formatShortDate,
  monthHasEnded,
  changeableLineId,
  lawfulDeductionHint,
  reimbursementDraftProblem,
  monthlyAmount,
  openPayrollMonths,
  parseAlertMonths,
  parseLineAmount,
  repeatLabel,
  runNextStep,
  staleAmong,
  staleTitle,
  withStagedEdit,
  STAGE_LABEL,
  STATUS_LABEL,
  totalsByCurrency,
  type LineDraft,
  type PayrollRun,
  type PayrollRunDetail,
  type StaleDraft,
  type PayslipAction,
  type PayslipAdjustment,
  type PayslipDetail,
  type PayslipItem,
  type PayslipStatus,
} from "../lib/payroll";
import type { SalaryComponent } from "../lib/salary-structure";
import Button from "../ui/Button";
import CompactTableDetails from "../ui/CompactTableDetails";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import PagedTable from "../ui/PagedTable";
import PayslipView, { PayslipDrawerHeader } from "../ui/PayslipView";
import RowActions, { type RowAction } from "../ui/RowActions";
import Select from "../ui/Select";
import SearchField from "../ui/SearchField";
import UnlockPeriodModal from "../ui/UnlockPeriodModal";

type Props = { permissions: string[]; tabs?: ReactNode };

type StatusFilter = "all" | PayslipStatus;

type PendingAction = { action: PayslipAction; ids: string[] };

type AdjustmentComponent = Pick<SalaryComponent, "name" | "componentType"> & {
  employeePf: boolean;
};
type AdjustmentDraft = Pick<PayslipAdjustment, "kind" | "label"> & {
  amount: string;
  months: number;
};
const emptyAdjustment: AdjustmentDraft = { kind: "earning", label: "", amount: "", months: 1 };
const MAX_REPEAT_MONTHS = 60;
type ItemDraft = Pick<PayslipAdjustment, "kind" | "label" | "amount"> & { months?: number };
const parseDays = (draft: string) => (draft.trim() === "" ? 0 : Number(draft));
const validDays = (value: number) =>
  Number.isFinite(value) && value >= 0 && value <= 31 && Math.round(value * 2) === value * 2;

const ACTION_COPY: Record<PayslipAction, { title: string; body: string; confirm: string }> = {
  finalize: {
    title: "Finalize payslips",
    body: "Each payslip is recalculated with the latest attendance, leave and salary, then locked for review. Reopen a payslip to change it again.",
    confirm: "Finalize",
  },
  reopen: {
    title: "Reopen payslips",
    body: "These payslips go back to draft and are recalculated so you can make changes.",
    confirm: "Reopen",
  },
  skip: {
    title: "Skip payslips",
    body: "Skipped people are not paid in this payroll. Any reimbursements on their payslips go back to the payout queue.",
    confirm: "Skip",
  },
  restore: {
    title: "Restore payslips",
    body: "These payslips return to draft and are recalculated.",
    confirm: "Restore",
  },
  publish: {
    title: "Publish payslips",
    body: "Employees can see and download published payslips, and included reimbursements are marked paid. Published payslips cannot be changed.",
    confirm: "Publish",
  },
};

const STATUS_FILTERS: StatusFilter[] = ["all", "draft", "finalized", "published", "skipped"];

type CardFocus = "grossEarnings" | "totalDeductions" | "reimbursementTotal" | "netPay";

function MoneyLines({ lines }: { lines: string[] }) {
  return lines.length === 1 ? (
    <>{lines[0]}</>
  ) : (
    <span className="payrun-money-lines">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}

function StaleList({ rows }: { rows: StaleDraft[] }) {
  return (
    <ul>
      {rows.map((row) => (
        <li key={row.payslipId}>
          <strong>{row.name}</strong>: {row.reasons.join(", ")}
        </li>
      ))}
    </ul>
  );
}

export default function OrgPayrollPage({ permissions, tabs }: Props) {
  const can = (permission: string) => permissions.includes(permission);
  const canCreate = can("payroll.create");
  const canEditPayroll = can("payroll.edit");
  const canDelete = can("payroll.delete");
  const canExport = can("payroll.export");
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const runId = searchParams.get("run");

  const [runs, setRuns] = useState<PayrollRun[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [today, setToday] = useState("");
  const [detail, setDetail] = useState<PayrollRunDetail | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const canEdit = canEditPayroll && !detail?.closed;
  const { orgSlug = "" } = useParams();
  const location = useLocation();
  const canAssignSalary = can("compensation.assign");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  // Summary card the table is narrowed to; clicking the card again clears it.
  const [cardFocus, setCardFocus] = useState<CardFocus | null>(null);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const [newRunOpen, setNewRunOpen] = useState(false);
  const [newRunMonth, setNewRunMonth] = useState("");
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [skipReason, setSkipReason] = useState("");
  const [lockPeriod, setLockPeriod] = useState(true);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [stale, setStale] = useState<StaleDraft[]>([]);
  const [confirmLock, setConfirmLock] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);

  const [customRangeOpen, setCustomRangeOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [alertsText, setAlertsText] = useState("");
  const now = new Date();
  const defaultCurrentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const defaultStartOfYear = `${now.getFullYear()}-01`;
  const [customRangeFrom, setCustomRangeFrom] = useState(defaultStartOfYear);
  const [customRangeTo, setCustomRangeTo] = useState(defaultCurrentMonth);
  const [customRangeDept, setCustomRangeDept] = useState("");
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);

  const [bulkDownloadOpen, setBulkDownloadOpen] = useState(false);
  const [bulkDownloadSelection, setBulkDownloadSelection] = useState<string[] | null>(null);

  useEffect(() => {
    if (canExport) {
      api<{ success: true; data: Array<{ id: string; name: string }> }>("/api/org/departments")
        .then((res) => {
          if (Array.isArray(res.data)) {
            setDepartments(res.data);
          }
        })
        .catch(() => {});
    }
  }, [canExport]);

  const [slip, setSlip] = useState<PayslipDetail | null>(null);
  const [slipLoadingId, setSlipLoadingId] = useState<string | null>(null);
  const [lopDraft, setLopDraft] = useState("");
  const [extraDaysDraft, setExtraDaysDraft] = useState("");
  const [adjustment, setAdjustment] = useState(emptyAdjustment);
  const adjustmentAmountRef = useRef<HTMLInputElement>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [itemFormOpen, setItemFormOpen] = useState(false);
  // Optional components switched on or off but not saved yet: componentId -> excluded.
  /** Unsaved changes to salary and tax lines, by component. */
  const [lineDrafts, setLineDrafts] = useState<Record<string, LineDraft>>({});
  // One-off items added, changed or removed but not saved yet. New items get ids "new-N".
  const [itemAdds, setItemAdds] = useState<Array<ItemDraft & { id: string }>>([]);
  const [itemEdits, setItemEdits] = useState<Record<string, ItemDraft>>({});
  const [itemRemovals, setItemRemovals] = useState<string[]>([]);
  // Repeating lines whose removal also stops the remaining months.
  const [stopPlans, setStopPlans] = useState<string[]>([]);
  const [repeatToRemove, setRepeatToRemove] = useState<PayslipAdjustment | null>(null);
  const [stopRepeat, setStopRepeat] = useState(false);
  const newItemSeq = useRef(0);
  const [editingAdjustment, setEditingAdjustment] = useState<Pick<
    PayslipAdjustment,
    "id" | "kind" | "label"
  > | null>(null);
  const [adjustmentComponents, setAdjustmentComponents] = useState<
    AdjustmentComponent[] | "unavailable" | null
  >(null);
  const [componentLoadAttempt, setComponentLoadAttempt] = useState(0);
  const slipTicket = useRef(0);
  const runIdRef = useRef(runId);
  const slipEditable = Boolean(slip && slip.status === "draft" && canEdit);
  const automaticEmployeePf = Boolean(slip?.automaticEmployeePf);
  const excludedPfAdjustments = slip?.automaticEmployeePf
    ? slip.adjustments.filter(
        (entry) => entry.employeePf && !slip.items.some((item) => item.sourceId === entry.id),
      )
    : [];

  useEffect(() => {
    if (!slipEditable) return;
    const controller = new AbortController();
    setAdjustmentComponents(null);
    api<{ success: true; data: AdjustmentComponent[] }>(
      "/api/org/payroll/runs/adjustment-components",
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) setAdjustmentComponents(res.data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAdjustmentComponents("unavailable");
      });
    return () => controller.abort();
  }, [runId, slipEditable, componentLoadAttempt]);

  const adjustmentNameOptions = Array.isArray(adjustmentComponents)
    ? adjustmentComponents
        .filter((component) => component.componentType === adjustment.kind)
        .map((component) => ({
          value: component.name,
          label: component.name,
          disabled: automaticEmployeePf && component.employeePf,
        }))
    : [];
  // Existing one-off labels may predate the component catalogue or have been renamed.
  if (
    editingAdjustment?.kind === adjustment.kind &&
    !adjustmentNameOptions.some((option) => option.value === editingAdjustment.label)
  ) {
    adjustmentNameOptions.unshift({
      value: editingAdjustment.label,
      label: editingAdjustment.label,
      disabled:
        automaticEmployeePf &&
        Boolean(slip?.adjustments.find((item) => item.id === editingAdjustment.id)?.employeePf),
    });
  }
  const isReimbursement = adjustment.kind === "reimbursement";
  const selectedAdjustment = isReimbursement
    ? adjustment.label.trim()
      ? { value: adjustment.label, label: adjustment.label, disabled: false }
      : undefined
    : adjustmentNameOptions.find((option) => option.value === adjustment.label);

  const loadRuns = useCallback(async () => {
    try {
      const res = await api<{
        success: true;
        data: { today: string; currency: string; runs: PayrollRun[] };
      }>("/api/org/payroll/runs");
      setRuns(res.data.runs);
      setToday(res.data.today);
      setListError(null);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load payroll.";
      showError(message);
      setListError(message);
    }
  }, [showError]);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const res = await api<{ success: true; data: PayrollRunDetail }>(
        `/api/org/payroll/runs/${id}`,
      );
      setDetail(res.data);
      setDetailError(null);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Could not load this payroll.");
    }
  }, []);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    setSelected(new Set());
    setStatusFilter("all");
    setSearch("");
    setShowExcluded(false);
    setPending(null);
    runIdRef.current = runId;
    if (!runId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    void loadDetail(runId);
  }, [runId, loadDetail]);

  // Checked apart from the payroll itself, so a slow or failed check never holds up the page.
  const hasDrafts = canEdit && (detail?.counts.draft ?? 0) > 0;
  useEffect(() => {
    setStale([]);
    if (!detail || !hasDrafts) return;
    const controller = new AbortController();
    api<{ success: true; data: StaleDraft[] }>(`/api/org/payroll/runs/${detail.id}/changes`, {
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) setStale(res.data);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [detail, hasDrafts]);

  const openRun = (id: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set("run", id);
    else next.delete("run");
    setSearchParams(next);
  };

  const applyDetail = (next: PayrollRunDetail) => {
    setDetail(next);
    setRuns((current) =>
      current ? current.map((run) => (run.id === next.id ? { ...run, ...next } : run)) : current,
    );
    setSelected((current) => {
      const ids = new Set(next.payslips.map((row) => row.id));
      return new Set([...current].filter((id) => ids.has(id)));
    });
  };

  const monthOptions = useMemo(
    () =>
      today
        ? openPayrollMonths(today, runs ?? []).map((row) => ({
            value: `${row.year}-${row.month}`,
            label: row.label,
          }))
        : [],
    [today, runs],
  );

  const startRun = async () => {
    const [year, month] = newRunMonth.split("-").map(Number);
    if (!year || !month) {
      showError("Choose a month.");
      return;
    }
    setBusy(true);
    try {
      const res = await api<{ success: true; data: PayrollRunDetail }>("/api/org/payroll/runs", {
        method: "POST",
        body: JSON.stringify({ year, month }),
      });
      setNewRunOpen(false);
      setRuns((current) => [res.data, ...(current ?? [])]);
      setDetail(res.data);
      openRun(res.data.id);
      showSuccess(`Payroll for ${res.data.label} is ready for review.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not start payroll.");
    } finally {
      setBusy(false);
    }
  };

  const openAlerts = async () => {
    try {
      const res = await api<{ success: true; data: { months: number[] } }>(
        "/api/org/payroll/runs/anniversary-alerts",
      );
      setAlertsText(res.data.months.join(", "));
      setAlertsOpen(true);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load anniversary alerts.");
    }
  };

  const saveAlerts = async () => {
    const months = parseAlertMonths(alertsText);
    if (!months) {
      showError("Enter whole months from 1 to 600, separated by commas, such as 12, 24.");
      return;
    }
    setBusy(true);
    try {
      await api("/api/org/payroll/runs/anniversary-alerts", {
        method: "PUT",
        body: JSON.stringify({ months }),
      });
      setAlertsOpen(false);
      showSuccess(
        months.length
          ? `You'll be reminded at ${months.join(", ")} months of service.`
          : "Anniversary alerts are off.",
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save anniversary alerts.");
    } finally {
      setBusy(false);
    }
  };

  const recalculate = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      const res = await api<{ success: true; data: PayrollRunDetail }>(
        `/api/org/payroll/runs/${detail.id}/recalculate`,
        { method: "POST" },
      );
      applyDetail(res.data);
      showSuccess("Draft payslips recalculated.");
      if (slip) {
        if (res.data.payslips.some((row) => row.id === slip.id)) void openSlip(slip.id, true);
        else closeSlip();
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not recalculate.");
    } finally {
      setBusy(false);
    }
  };

  const lockMonth = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      const res = await api<{ success: true; data: PayrollRunDetail }>(
        `/api/org/payroll/runs/${detail.id}/lock`,
        { method: "POST" },
      );
      applyDetail(res.data);
      setConfirmLock(false);
      showSuccess(`${detail.label} locked.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not lock this month.");
    } finally {
      setBusy(false);
    }
  };

  const addMissing = async (person: { membershipId: string; name: string }) => {
    if (!detail) return;
    setBusy(true);
    try {
      const res = await api<{ success: true; data: { run: PayrollRunDetail } }>(
        "/api/org/payroll/runs/add-missing",
        {
          method: "POST",
          body: JSON.stringify({ membershipId: person.membershipId, runId: detail.id }),
        },
      );
      applyDetail(res.data.run);
      showSuccess(`${person.name} added to ${detail.label} payroll. Review the new draft.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not add them to payroll.");
    } finally {
      setBusy(false);
    }
  };

  const publishLeavesNothingOpen = (ids: string[]) => {
    if (!detail) return false;
    const chosen = new Set(ids);
    return detail.payslips.every(
      (row) => row.status === "published" || row.status === "skipped" || chosen.has(row.id),
    );
  };

  const runAction = async () => {
    if (!detail || !pending) return;
    setBusy(true);
    try {
      const res = await api<{ success: true; data: PayrollRunDetail }>(
        `/api/org/payroll/runs/${detail.id}/actions`,
        {
          method: "POST",
          body: JSON.stringify({
            action: pending.action,
            payslipIds: pending.ids,
            reason: pending.action === "skip" ? skipReason.trim() || null : undefined,
            lockPeriod:
              pending.action === "publish" &&
              publishLeavesNothingOpen(pending.ids) &&
              monthHasEnded(detail.year, detail.month, today)
                ? lockPeriod
                : false,
          }),
        },
      );
      applyDetail(res.data);
      setSelected(new Set());
      showSuccess(
        `${pending.ids.length} payslip${pending.ids.length === 1 ? "" : "s"} ${
          pending.action === "finalize"
            ? "finalized"
            : pending.action === "publish"
              ? "published"
              : pending.action === "skip"
                ? "skipped"
                : pending.action === "reopen"
                  ? "reopened"
                  : "restored"
        }.`,
      );
      if (slip && pending.ids.includes(slip.id)) void openSlip(slip.id, true);
      setPending(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update payslips.");
    } finally {
      setBusy(false);
    }
  };

  const deleteRun = async () => {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/api/org/payroll/runs/${detail.id}`, { method: "DELETE" });
      setRuns((current) => (current ?? []).filter((run) => run.id !== detail.id));
      setConfirmDelete(false);
      openRun(null);
      showSuccess(`Payroll for ${detail.label} deleted.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete payroll.");
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    if (!detail || downloading) return;
    setDownloading("export");
    try {
      await downloadFromApi(
        `/api/org/payroll/runs/${detail.id}/export`,
        `payroll_${detail.year}-${String(detail.month).padStart(2, "0")}.csv`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not export.");
    } finally {
      setDownloading(null);
    }
  };

  const downloadCustomRange = async () => {
    if (!customRangeFrom || !customRangeTo) {
      showError("Please specify both 'From' and 'To' months.");
      return;
    }
    if (customRangeFrom > customRangeTo) {
      showError("'From' month cannot be later than 'To' month.");
      return;
    }
    setDownloading("range_bulk");
    try {
      await downloadFromApi(
        "/api/org/payroll/runs/bulk-download",
        `payslips_${customRangeFrom}_to_${customRangeTo}.zip`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            from: customRangeFrom,
            to: customRangeTo,
            departmentId: customRangeDept || undefined,
          }),
        },
      );
      setCustomRangeOpen(false);
      showSuccess("Payslips ZIP downloaded.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslips.");
    } finally {
      setDownloading(null);
    }
  };

  async function openSlip(id: string, keepOpen = false) {
    if (!detail) return;
    const ticket = ++slipTicket.current;
    if (!keepOpen) setSlipLoadingId(id);
    try {
      const res = await api<{ success: true; data: PayslipDetail }>(
        `/api/org/payroll/runs/${detail.id}/payslips/${id}`,
      );
      if (ticket !== slipTicket.current) return;
      setSlip(res.data);
      setLopDraft(String(res.data.manualLopDays || ""));
      setExtraDaysDraft(String(res.data.extraDays || ""));
      if (!keepOpen) {
        setAdjustment(emptyAdjustment);
        setEditingAdjustment(null);
        setAdjustOpen(false);
        setItemFormOpen(false);
        setLineDrafts({});
        setItemAdds([]);
        setItemEdits({});
        setItemRemovals([]);
        setStopPlans([]);
      }
    } catch (err) {
      if (ticket === slipTicket.current) {
        showError(err instanceof Error ? err.message : "Could not open payslip.");
      }
    } finally {
      if (ticket === slipTicket.current) setSlipLoadingId(null);
    }
  }

  const closeSlip = () => {
    slipTicket.current += 1;
    setSlip(null);
  };

  const editSlip = async (path: string, init: RequestInit, success?: string) => {
    if (!detail || !slip) return;
    setBusy(true);
    try {
      const res = await api<{ success: true; data: PayslipDetail }>(
        `/api/org/payroll/runs/${detail.id}/payslips/${slip.id}${path}`,
        init,
      );
      setSlip(res.data);
      setLopDraft(String(res.data.manualLopDays || ""));
      setExtraDaysDraft(String(res.data.extraDays || ""));
      if (success) showSuccess(success);
      void loadDetail(detail.id);
      return true;
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update payslip.");
      if (err instanceof Error && /no longer qualifies/i.test(err.message)) {
        closeSlip();
        void loadDetail(detail.id);
      }
      return false;
    } finally {
      setBusy(false);
    }
  };

  const lopDirty = slip ? parseDays(lopDraft) !== slip.manualLopDays : false;
  const extraDaysDirty = slip ? parseDays(extraDaysDraft) !== slip.extraDays : false;
  // Opening the amount box without changing the number is not a change.
  const dirtyLines = Object.entries(lineDrafts).filter(
    ([id, draft]) =>
      !("amount" in draft) ||
      parseLineAmount(draft.amount) !==
        slip?.items.find(
          (item) => item.componentId === id && item.section !== "employer_contribution",
        )?.amount ||
      (draft.reason ?? "").trim() !==
        (slip?.lineChanges?.find((change) => change.componentId === id)?.reason ?? ""),
  );
  /** What a reimbursement's claim is for. Null for other lines. */
  const claimedAmount = (id: string) => {
    const item = slip?.items.find((row) => row.componentId === id);
    if (item?.section !== "reimbursement") return null;
    return slip?.lineChanges?.find((row) => row.componentId === id)?.calculated ?? item.amount;
  };
  const claimProblem = (id: string, draft: LineDraft) => {
    const claimed = claimedAmount(id);
    return claimed === null || !("amount" in draft)
      ? null
      : reimbursementDraftProblem(draft, claimed);
  };
  const itemsDirty =
    itemAdds.length > 0 || itemRemovals.length > 0 || Object.keys(itemEdits).length > 0;
  const adjustDirty = lopDirty || extraDaysDirty || dirtyLines.length > 0 || itemsDirty;
  const changeCount =
    Number(lopDirty) +
    Number(extraDaysDirty) +
    dirtyLines.length +
    itemAdds.length +
    new Set([...itemRemovals, ...Object.keys(itemEdits)]).size;

  const setLineDraft = (id: string, draft: LineDraft | null) =>
    setLineDrafts(({ [id]: _previous, ...rest }) => (draft ? { ...rest, [id]: draft } : rest));

  const stepDays = (draft: string, set: (value: string) => void, delta: number) => {
    const current = parseDays(draft);
    const next = Math.min(31, Math.max(0, (Number.isFinite(current) ? current : 0) + delta));
    set(next ? String(next) : "");
  };

  const discardAdjustChanges = () => {
    if (!slip) return;
    setLopDraft(String(slip.manualLopDays || ""));
    setExtraDaysDraft(String(slip.extraDays || ""));
    setLineDrafts({});
    setItemAdds([]);
    setItemEdits({});
    setItemRemovals([]);
    setStopPlans([]);
    cancelEditAdjustment();
  };

  const itemFormPending = () => {
    if (!itemFormOpen || !(adjustment.label.trim() || adjustment.amount.trim())) return false;
    showError("Add or cancel the one-off item first.");
    return true;
  };

  const saveAdjustChanges = async () => {
    if (itemFormPending()) return;
    const lop = parseDays(lopDraft);
    const extra = parseDays(extraDaysDraft);
    if (!validDays(lop) || !validDays(extra)) {
      showError("Enter days in whole or half days, between 0 and 31.");
      return;
    }
    const badLine = dirtyLines.find(
      ([, draft]) => "amount" in draft && parseLineAmount(draft.amount) === null,
    );
    if (badLine) {
      const label = slip?.items.find((item) => item.componentId === badLine[0])?.label;
      showError(`Enter an amount above zero for ${label}, or remove the line.`);
      return;
    }
    const badClaim = dirtyLines.find(([id, draft]) => claimProblem(id, draft));
    if (badClaim) {
      const label = slip?.items.find((item) => item.componentId === badClaim[0])?.label;
      showError(
        claimProblem(...badClaim) === "reason"
          ? `Enter a reason for ${label}. The employee will see it.`
          : `${label} cannot be more than the claim, ${formatPayslipMoney(claimedAmount(badClaim[0])!, slip!.currency)}.`,
      );
      return;
    }
    if (lopDirty || extraDaysDirty || dirtyLines.length > 0) {
      // Together, because one change can recalculate another's line away.
      const ok = await editSlip("", {
        method: "PATCH",
        body: JSON.stringify({
          ...(lopDirty ? { manualLopDays: lop } : {}),
          ...(extraDaysDirty ? { extraDays: extra } : {}),
          ...(dirtyLines.length > 0
            ? {
                lines: dirtyLines.map(([componentId, draft]) => ({
                  componentId,
                  ...("amount" in draft
                    ? {
                        amount: parseLineAmount(draft.amount),
                        ...(draft.reason?.trim() ? { reason: draft.reason.trim() } : {}),
                      }
                    : draft),
                })),
              }
            : {}),
        }),
      });
      if (!ok) return;
    }
    setLineDrafts({});
    // Saved one at a time: each reply is the updated payslip, so they cannot run in
    // parallel. Whatever is left after a failure stays pending.
    for (const id of itemRemovals) {
      // oxlint-disable-next-line no-await-in-loop -- saves must run in order
      const ok = await editSlip(`/adjustments/${id}${stopPlans.includes(id) ? "?stop=true" : ""}`, {
        method: "DELETE",
      });
      if (!ok) return;
      setItemRemovals((current) => current.filter((entry) => entry !== id));
      setStopPlans((current) => current.filter((entry) => entry !== id));
      setItemEdits(({ [id]: _removed, ...rest }) => rest);
    }
    for (const [id, item] of Object.entries(itemEdits)) {
      if (itemRemovals.includes(id)) continue;
      // oxlint-disable-next-line no-await-in-loop -- saves must run in order
      const ok = await editSlip(`/adjustments/${id}`, {
        method: "PATCH",
        body: JSON.stringify(item),
      });
      if (!ok) return;
      setItemEdits(({ [id]: _saved, ...rest }) => rest);
    }
    for (const { id, ...item } of itemAdds) {
      // oxlint-disable-next-line no-await-in-loop -- saves must run in order
      const ok = await editSlip("/adjustments", { method: "POST", body: JSON.stringify(item) });
      if (!ok) return;
      setItemAdds((current) => current.filter((entry) => entry.id !== id));
    }
    showSuccess("Payslip updated.");
  };

  // Editing: a saved repeating item keeps the months already taken as its lowest.
  const editingRepeat =
    slip?.adjustments.find((entry) => entry.id === editingAdjustment?.id)?.repeat ?? null;
  const canSetMonths =
    adjustment.kind !== "reimbursement" &&
    (!editingAdjustment || editingAdjustment.id.startsWith("new-") || Boolean(editingRepeat));
  const minMonths = editingRepeat?.instalment ?? 1;

  const stageAdjustment = () => {
    const amount = Number(adjustment.amount);
    if (!selectedAdjustment || selectedAdjustment.disabled) {
      showError(
        selectedAdjustment?.disabled
          ? "Payroll already deducts employee PF for this payslip."
          : isReimbursement
            ? "Name the reimbursement."
            : "Select a salary component.",
      );
      return;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      showError("Enter an amount greater than zero.");
      return;
    }
    if (canSetMonths && adjustment.months < minMonths) {
      showError(`${minMonths} months are already taken, counting this payslip.`);
      return;
    }
    const item: ItemDraft = {
      kind: adjustment.kind,
      label: adjustment.label.trim(),
      amount: Math.round(amount * 100) / 100,
      ...(canSetMonths && (editingRepeat || adjustment.months > 1)
        ? { months: adjustment.months }
        : {}),
    };
    const editingId = editingAdjustment?.id;
    if (!editingId) {
      newItemSeq.current += 1;
      setItemAdds((current) => [...current, { ...item, id: `new-${newItemSeq.current}` }]);
    } else if (editingId.startsWith("new-")) {
      setItemAdds((current) =>
        current.map((entry) => (entry.id === editingId ? { ...item, id: editingId } : entry)),
      );
    } else {
      const saved = slip?.adjustments.find((entry) => entry.id === editingId);
      const unchanged =
        saved &&
        saved.kind === item.kind &&
        saved.label === item.label &&
        monthlyAmount(saved) === item.amount &&
        saved.repeat?.totalMonths === item.months;
      setItemEdits(({ [editingId]: _previous, ...rest }) =>
        unchanged ? rest : { ...rest, [editingId]: item },
      );
    }
    setAdjustment({ kind: adjustment.kind, label: "", amount: "", months: 1 });
    setEditingAdjustment(null);
    setItemFormOpen(false);
  };

  const editAdjustment = (
    item: Pick<PayslipAdjustment, "id" | "kind" | "label" | "amount" | "repeat"> & {
      months?: number;
    },
  ) => {
    setAdjustment({
      kind: item.kind,
      label: item.label,
      amount: String(monthlyAmount(item)),
      months: item.repeat?.totalMonths ?? item.months ?? 1,
    });
    setEditingAdjustment({ id: item.id, kind: item.kind, label: item.label });
    setAdjustOpen(true);
    setItemFormOpen(true);
    // The form sits above the payslip lines, often scrolled out of view.
    requestAnimationFrame(() => {
      adjustmentAmountRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      adjustmentAmountRef.current?.focus({ preventScroll: true });
    });
  };

  const lineAmount = (item: PayslipItem) => {
    const id = changeableLineId(item);
    const draft = id ? lineDrafts[id] : undefined;
    if (!id || !draft || !("amount" in draft)) return undefined;
    return (
      <>
        <input
          className="payslip-amount-input"
          inputMode="decimal"
          autoFocus
          value={draft.amount}
          disabled={busy}
          aria-label={`${item.label} amount this month`}
          aria-invalid={
            parseLineAmount(draft.amount) === null || claimProblem(id, draft) === "amount"
          }
          onChange={(event) => setLineDraft(id, { ...draft, amount: event.target.value })}
        />
        <small className="payslip-amount-was">
          was {formatPayslipMoney(item.amount, slip!.currency)}
        </small>
      </>
    );
  };

  const lineReason = (item: PayslipItem) => {
    const id = changeableLineId(item);
    const draft = id ? lineDrafts[id] : undefined;
    if (!id || !draft || !("amount" in draft)) return null;
    return (
      <label className="payslip-reason-field">
        Reason (the employee will see this)
        <input
          value={draft.reason ?? ""}
          maxLength={200}
          disabled={busy}
          aria-label={`Reason for changing ${item.label}`}
          aria-invalid={claimProblem(id, draft) === "reason"}
          onChange={(event) => setLineDraft(id, { ...draft, reason: event.target.value })}
        />
      </label>
    );
  };

  const lineActions = (item: PayslipItem) => {
    const id = changeableLineId(item);
    if (!id || !slip) return null;
    const draft = lineDrafts[id];
    const change = slip.lineChanges?.find((row) => row.componentId === id);
    const putBack = (
      <button
        type="button"
        className="payrun-adjust-undo payslip-line-reset"
        onClick={() => setLineDraft(id, { excluded: false })}
        disabled={busy}
        aria-label={`${change?.amount === null ? "Put back" : "Reset"} ${item.label}`}
      >
        {change?.amount === null ? "Put back" : "Reset"}
      </button>
    );
    if (!draft) {
      if (change?.amount === null) return putBack;
      return (
        <>
          <span className="payrun-row-actions">
            <button
              type="button"
              className="payrun-remove"
              onClick={() =>
                setLineDraft(id, { amount: String(item.amount), reason: change?.reason })
              }
              disabled={busy}
              aria-label={`Change ${item.label} this month`}
            >
              <Pencil size={12} />
            </button>
            <button
              type="button"
              className="payrun-remove"
              onClick={() => setLineDraft(id, { excluded: true })}
              disabled={busy}
              aria-label={`Leave out ${item.label} this month`}
            >
              <X size={13} />
            </button>
          </span>
          {change ? putBack : null}
        </>
      );
    }
    const leaveOut = "excluded" in draft && draft.excluded;
    const hint =
      item.section === "reimbursement" || ("excluded" in draft && !draft.excluded)
        ? null
        : lawfulDeductionHint(item.label);
    return (
      <>
        <span className="payrun-adjust-state is-unsaved payslip-line-state">
          {leaveOut
            ? "Not this month"
            : "amount" in draft
              ? dirtyLines.some(([key]) => key === id)
                ? "Not saved"
                : "Editing"
              : `Back to ${formatPayslipMoney(change?.calculated ?? item.amount, slip.currency)}`}
        </span>
        <button
          type="button"
          className={`payrun-adjust-undo ${leaveOut ? "payslip-line-undo" : "payslip-line-reset"}`}
          onClick={() => setLineDraft(id, null)}
          disabled={busy}
          aria-label={`Undo the change to ${item.label}`}
        >
          Undo
        </button>
        {hint ? (
          <span className="payslip-line-hint">
            <AlertTriangle size={13} aria-hidden /> {hint}
          </span>
        ) : null}
      </>
    );
  };

  const addItem = (kind: "earning" | "deduction") => {
    if (itemFormPending()) return;
    setAdjustment({ ...emptyAdjustment, kind });
    setEditingAdjustment(null);
    setAdjustOpen(true);
    setItemFormOpen(true);
    requestAnimationFrame(() =>
      adjustmentAmountRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }),
    );
  };

  const cancelEditAdjustment = () => {
    setAdjustment(emptyAdjustment);
    setEditingAdjustment(null);
    setItemFormOpen(false);
  };

  const stageRemoval = (id: string, decided = false) => {
    const saved = slip?.adjustments.find((entry) => entry.id === id);
    if (saved?.repeat && !decided) {
      setStopRepeat(false);
      setRepeatToRemove(saved);
      return;
    }
    if (id === editingAdjustment?.id) cancelEditAdjustment();
    if (id.startsWith("new-")) {
      setItemAdds((current) => current.filter((entry) => entry.id !== id));
      return;
    }
    setItemRemovals((current) => (current.includes(id) ? current : [...current, id]));
    setAdjustOpen(true);
  };

  const removeFromLine = (id: string) => {
    stageRemoval(id);
    // Undo and Save sit in the panel above the payslip lines, often scrolled out of view.
    requestAnimationFrame(() => {
      const row = document.getElementById(`payrun-adjust-item-${id}`);
      row?.scrollIntoView({ block: "center", behavior: "smooth" });
      row?.querySelector("button")?.focus({ preventScroll: true });
    });
  };

  const undoRemoval = (id: string) => {
    setItemRemovals((current) => current.filter((entry) => entry !== id));
    setStopPlans((current) => current.filter((entry) => entry !== id));
  };

  const downloadSlip = async (id: string) => {
    if (!detail || downloading) return;
    setDownloading(id);
    try {
      await downloadFromApi(`/api/org/payroll/runs/${detail.id}/payslips/${id}/pdf`, "payslip.pdf");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslip.");
    } finally {
      setDownloading(null);
    }
  };

  const visibleRows = useMemo(() => {
    if (!detail) return [];
    const term = search.trim().toLowerCase();
    const rows = detail.payslips.filter((row) => {
      if (statusFilter !== "all" && row.status !== statusFilter) return false;
      if (cardFocus && (row.status === "skipped" || row[cardFocus] === 0)) return false;
      if (!term) return true;
      return [row.employee.name, row.employee.employeeNumber, row.employee.department]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(term));
    });
    return cardFocus ? [...rows].sort((a, b) => b[cardFocus] - a[cardFocus]) : rows;
  }, [detail, statusFilter, cardFocus, search]);

  // No column for reimbursements when nobody in this payroll has any.
  const showReimbursements = Boolean(detail?.payslips.some((row) => row.reimbursementTotal !== 0));
  const selectedRows = detail ? detail.payslips.filter((row) => selected.has(row.id)) : [];
  const selectionActions = canEdit
    ? actionsForSelection(selectedRows.map((row) => row.status))
    : [];
  const canSelect = canEdit || canExport;
  const selectableRows = canExport
    ? visibleRows
    : visibleRows.filter((row) => row.status !== "published");
  const allVisibleSelected =
    selectableRows.length > 0 && selectableRows.every((row) => selected.has(row.id));

  const toggleAll = () => {
    setSelected((current) => {
      const next = new Set(current);
      if (allVisibleSelected) selectableRows.forEach((row) => next.delete(row.id));
      else selectableRows.forEach((row) => next.add(row.id));
      return next;
    });
  };

  const toggleOne = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const targetSlips = useMemo(() => {
    if (!detail) return [];
    if (bulkDownloadSelection && bulkDownloadSelection.length > 0) {
      const idSet = new Set(bulkDownloadSelection);
      return detail.payslips.filter((r) => idSet.has(r.id));
    }
    return visibleRows;
  }, [detail, bulkDownloadSelection, visibleRows]);

  const eligibleSlips = useMemo(
    () => targetSlips.filter((r) => r.status === "finalized" || r.status === "published"),
    [targetSlips],
  );
  const draftSlipsCount = useMemo(
    () => targetSlips.filter((r) => r.status === "draft").length,
    [targetSlips],
  );
  const skippedSlipsCount = useMemo(
    () => targetSlips.filter((r) => r.status === "skipped").length,
    [targetSlips],
  );

  const downloadRunPayslips = async () => {
    if (!detail || eligibleSlips.length === 0 || downloading) return;
    setDownloading("run_bulk");
    try {
      const monthStr = String(detail.month).padStart(2, "0");
      await downloadFromApi(
        `/api/org/payroll/runs/${detail.id}/payslips/bulk-download`,
        `payslips_${detail.year}-${monthStr}.zip`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            payslipIds: eligibleSlips.map((r) => r.id),
          }),
        },
      );
      setBulkDownloadOpen(false);
      showSuccess(
        `Downloaded ${eligibleSlips.length} payslip${eligibleSlips.length === 1 ? "" : "s"}.`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslips.");
    } finally {
      setDownloading(null);
    }
  };

  const askAction = async (action: PayslipAction, ids: string[]) => {
    if (ids.length === 0) return;
    if (action === "finalize" && detail) {
      // Someone may have changed a salary or leave since this page was opened.
      setBusy(true);
      try {
        const res = await api<{ success: true; data: StaleDraft[] }>(
          `/api/org/payroll/runs/${detail.id}/changes`,
        );
        if (runIdRef.current === detail.id) setStale(res.data);
      } catch {
        // Keep the last known result; finalizing recalculates in any case.
      } finally {
        setBusy(false);
      }
      // They moved to another month while this was checking.
      if (runIdRef.current !== detail.id) return;
    }
    setSkipReason("");
    setLockPeriod(true);
    setPending({ action, ids });
  };

  const askSlipAction = (action: PayslipAction, id: string) => {
    if (action === "finalize") {
      if (itemFormPending()) return;
      if (adjustDirty) {
        setAdjustOpen(true);
        showError("Save or discard your changes before finalizing.");
        return;
      }
    }
    void askAction(action, [id]);
  };

  const idsWithStatus = (status: PayslipStatus) =>
    detail ? detail.payslips.filter((row) => row.status === status).map((row) => row.id) : [];

  if (runs === null) {
    return listError ? (
      <div className="payrun-page">
        <div className="payrun-empty">
          <AlertTriangle size={28} aria-hidden />
          <h3>Payroll could not be loaded</h3>
          <p>{listError}</p>
          <Button variant="ghost" onClick={() => void loadRuns()}>
            <RefreshCw size={15} aria-hidden /> Try again
          </Button>
        </div>
      </div>
    ) : (
      <LoadingMark label="Loading payroll" />
    );
  }

  const newRunModal = (
    <FormModal
      open={newRunOpen}
      title="Run payroll"
      description="Payslips are calculated from each person's salary, joining and exit dates, approved unpaid leave and reimbursements ready for payout."
      submitLabel="Calculate payslips"
      busy={busy}
      onClose={() => setNewRunOpen(false)}
      onSubmit={startRun}
    >
      {monthOptions.length === 0 ? (
        <p className="payrun-muted">Every recent month already has a payroll.</p>
      ) : (
        <label className="payrun-field">
          <span>Month</span>
          <Select
            value={newRunMonth}
            onChange={setNewRunMonth}
            options={monthOptions}
            placeholder="Choose a month"
            aria-label="Payroll month"
          />
        </label>
      )}
    </FormModal>
  );

  const alertsModal = (
    <FormModal
      open={alertsOpen}
      title="Anniversary alerts"
      description="Payroll lists who reaches these months of service in the month being paid, and people who can edit payroll get a notification. Pay does not change on its own."
      submitLabel="Save"
      busy={busy}
      onClose={() => setAlertsOpen(false)}
      onSubmit={saveAlerts}
    >
      <label className="payrun-field">
        <span>Months of service</span>
        <input
          type="text"
          inputMode="numeric"
          value={alertsText}
          onChange={(event) => setAlertsText(event.target.value)}
          placeholder="12, 24"
        />
      </label>
      <p className="payrun-hint">Separate months with commas. Leave empty to turn alerts off.</p>
    </FormModal>
  );

  const customRangeModal = (
    <FormModal
      open={customRangeOpen}
      title="Bulk download payslips"
      description="Download all finalized and published payslips across multiple payroll runs as a single ZIP file."
      submitLabel={downloading === "range_bulk" ? "Downloading…" : "Download ZIP"}
      busy={downloading === "range_bulk"}
      onClose={() => setCustomRangeOpen(false)}
      onSubmit={downloadCustomRange}
    >
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr 1fr",
          gap: "12px",
          marginBottom: "12px",
        }}
      >
        <label className="payrun-field">
          <span>From Month</span>
          <input
            type="month"
            value={customRangeFrom}
            onChange={(e) => setCustomRangeFrom(e.target.value)}
          />
        </label>
        <label className="payrun-field">
          <span>To Month</span>
          <input
            type="month"
            value={customRangeTo}
            onChange={(e) => setCustomRangeTo(e.target.value)}
          />
        </label>
      </div>
      {departments.length > 0 ? (
        <label className="payrun-field">
          <span>Department (optional)</span>
          <Select
            value={customRangeDept}
            onChange={setCustomRangeDept}
            options={[
              { value: "", label: "All departments" },
              ...departments.map((d) => ({ value: d.id, label: d.name })),
            ]}
            placeholder="All departments"
            aria-label="Department filter"
          />
        </label>
      ) : null}
    </FormModal>
  );

  if (!runId) {
    return (
      <div className="payrun-page">
        <header className="payrun-header">
          <div>
            <h1>Payroll</h1>
            <p>Run monthly payroll, review each payslip, then publish them to employees.</p>
          </div>
          <div className="payrun-header-actions">
            <Link className="btn ghost" to={orgPath(orgSlug, "upload-payslips")}>
              <Upload size={15} aria-hidden /> Upload payslips
            </Link>
            {canEditPayroll ? (
              <Button variant="ghost" onClick={openAlerts}>
                <Gift size={15} aria-hidden /> Anniversary alerts
              </Button>
            ) : null}
            {canExport && runs.length > 0 ? (
              <Button
                variant="ghost"
                onClick={() => setCustomRangeOpen(true)}
                disabled={downloading !== null}
              >
                <Download size={15} aria-hidden /> Bulk download payslips
              </Button>
            ) : null}
            {canCreate ? (
              <Button
                onClick={() => {
                  setNewRunMonth(monthOptions[0]?.value ?? "");
                  setNewRunOpen(true);
                }}
              >
                <Plus size={16} aria-hidden /> Run payroll
              </Button>
            ) : null}
          </div>
        </header>

        {tabs}

        {runs.length === 0 ? (
          <div className="payrun-empty">
            <Wallet size={30} aria-hidden />
            <h3>No payroll yet</h3>
            <p>
              Start with the month you want to pay. Payslips are calculated as drafts, which you
              review and finalize before publishing them to employees.
            </p>
            <ol className="payrun-steps">
              <li>
                <strong>Calculate</strong> drafts from salary, attendance and reimbursements
              </li>
              <li>
                <strong>Review</strong> and add one-off earnings, deductions or loss-of-pay days
              </li>
              <li>
                <strong>Publish</strong> so employees can view and download their payslips
              </li>
            </ol>
          </div>
        ) : (
          <PagedTable
            items={runs}
            resetKey={runs.length}
            itemLabel="payroll runs"
            className="payrun-table-wrap"
          >
            {(rows) => (
              <table className="payrun-table payrun-table--runs data-table">
                <colgroup>
                  <col className="payrun-run-month-col" />
                  <col className="payrun-run-status-col" />
                  <col className="payrun-run-lock-col" />
                  <col className="payrun-run-employees-col" />
                  <col className="payrun-run-gross-col" />
                  <col className="payrun-run-net-col" />
                  <col className="payrun-run-progress-col" />
                  <col className="payrun-run-chevron-col" />
                </colgroup>
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Status</th>
                    <th>Attendance</th>
                    <th className="num">Employees</th>
                    <th className="num">Gross earnings</th>
                    <th className="num">Net pay</th>
                    <th>Progress</th>
                    <th aria-label="Open" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((run) => (
                    <tr key={run.id} className="is-clickable" onClick={() => openRun(run.id)}>
                      <td className="payrun-strong">{run.label}</td>
                      <td>
                        <span className={`payrun-stage is-${run.stage}`}>
                          {STAGE_LABEL[run.stage]}
                        </span>
                      </td>
                      <td>{run.periodLocked ? "Locked" : "Open"}</td>
                      <td className="num">{run.totals.employees}</td>
                      <td className="num">
                        <MoneyLines
                          lines={totalsByCurrency(run.totals, "grossEarnings", run.currency)}
                        />
                      </td>
                      <td className="num payrun-strong">
                        <MoneyLines lines={totalsByCurrency(run.totals, "netPay", run.currency)} />
                      </td>
                      <td className="payrun-progress-cell">
                        <div className="payrun-progress">
                          {(["draft", "finalized", "published", "skipped"] as const)
                            .filter((status) => run.counts[status] > 0)
                            .map((status) => (
                              <span key={status} className={`payrun-count is-${status}`}>
                                {run.counts[status]} {STATUS_LABEL[status].toLowerCase()}
                              </span>
                            ))}
                        </div>
                      </td>
                      <td className="payrun-chevron">
                        <ChevronRight size={16} aria-hidden />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
        )}
        {newRunModal}
        {customRangeModal}
        {alertsModal}
      </div>
    );
  }

  if (!detail || detail.id !== runId) {
    return detailError ? (
      <div className="payrun-page">
        <button type="button" className="payrun-back" onClick={() => openRun(null)}>
          <ArrowLeft size={15} aria-hidden /> All payrolls
        </button>
        <div className="payrun-empty">
          <AlertTriangle size={28} aria-hidden />
          <h3>{detailError}</h3>
        </div>
      </div>
    ) : (
      <LoadingMark label="Loading payroll" />
    );
  }

  const counts = detail.counts;
  const pendingCopy = pending ? ACTION_COPY[pending.action] : null;
  const monthEnded = monthHasEnded(detail.year, detail.month, today);
  const earlierDrafts =
    canEdit && counts.draft > 0 ? describeMonths(earlierDraftMonths(runs ?? [], detail)) : "";
  const nextStep = canEdit
    ? runNextStep({
        counts,
        staleDrafts: stale.length,
        periodLocked: detail.periodLocked,
        monthEnded,
      })
    : null;
  const staleIds = new Set(stale.map((row) => row.payslipId));
  const pendingStale = pending?.action === "finalize" ? staleAmong(stale, pending.ids) : [];
  const monthName = detail.label.split(" ")[0];
  const downloads: RowAction[] = canExport
    ? [
        ...(detail.payslips.length > 0
          ? [
              {
                kind: "payslips" as const,
                onSelect: () => {
                  setBulkDownloadSelection(null);
                  setBulkDownloadOpen(true);
                },
              },
            ]
          : []),
        { kind: "sheet", onSelect: () => void exportCsv() },
      ]
    : [];
  const showLockOption =
    pending?.action === "publish" && !detail.periodLocked && publishLeavesNothingOpen(pending.ids);

  return (
    <div className="payrun-page">
      <button type="button" className="payrun-back" onClick={() => openRun(null)}>
        <ArrowLeft size={15} aria-hidden /> All payrolls
      </button>

      <header className="payrun-header">
        <div>
          <h1>
            {detail.label} payroll{" "}
            <span className={`payrun-stage is-${detail.stage}`}>{STAGE_LABEL[detail.stage]}</span>
          </h1>
          <p>
            {formatShortDate(detail.periodStart)} – {formatShortDate(detail.periodEnd)} · Last
            calculated {formatShortDate(detail.calculatedAt)}
          </p>
          <div className="payrun-lock-line">
            <span className="payrun-locked">
              {detail.periodLocked ? (
                <>
                  <Lock size={13} aria-hidden /> Leave and attendance locked
                </>
              ) : (
                <>
                  <Unlock size={13} aria-hidden /> Leave and attendance open
                </>
              )}
            </span>
            {!detail.periodLock ? (
              today && !monthEnded ? (
                <span>Can be locked after {formatShortDate(detail.periodEnd)}</span>
              ) : null
            ) : !detail.periodLock.coversMonth ? (
              <span>
                Locked by “{detail.periodLock.periodName}”
                {hasPayrollLockAccess(permissions) ? (
                  <>
                    {" · "}
                    <Link to="?tab=locks">Period locks</Link>
                  </>
                ) : null}
              </span>
            ) : hasPayrollLockAccess(permissions) ? (
              <button type="button" className="text-btn" onClick={() => setUnlocking(true)}>
                Unlock
              </button>
            ) : null}
          </div>
        </div>
        <div className="payrun-header-actions">
          {canEdit && (counts.draft > 0 || counts.published === 0 || detail.excluded.length > 0) ? (
            <Button
              variant="ghost"
              className={stale.length > 0 ? "payrun-warning" : ""}
              onClick={() => void recalculate()}
              disabled={busy}
            >
              <RefreshCw size={15} aria-hidden /> Recalculate
              {stale.length > 0 ? ` ${stale.length} draft${stale.length === 1 ? "" : "s"}` : ""}
            </Button>
          ) : null}
          <RowActions
            items={downloads}
            subject="Download"
            disabled={downloading !== null}
            trigger={
              <>
                <Download size={15} aria-hidden /> Download <ChevronDown size={15} aria-hidden />
              </>
            }
          />
          {canEdit && counts.draft > 0 ? (
            <Button
              variant={nextStep === "finalize" ? "primary" : "ghost"}
              onClick={() => void askAction("finalize", idsWithStatus("draft"))}
              disabled={busy}
            >
              Finalize {counts.draft} draft{counts.draft === 1 ? "" : "s"}
            </Button>
          ) : nextStep === "publish" ? (
            <Button
              onClick={() => void askAction("publish", idsWithStatus("finalized"))}
              disabled={busy}
            >
              Publish {counts.finalized} payslip{counts.finalized === 1 ? "" : "s"}
            </Button>
          ) : nextStep === "lock" ? (
            <Button onClick={() => setConfirmLock(true)} disabled={busy}>
              <Lock size={15} aria-hidden /> Lock {monthName}
            </Button>
          ) : null}
          {canDelete && counts.published === 0 ? (
            <RowActions
              items={[
                {
                  kind: "delete",
                  label: "Delete payroll",
                  onSelect: () => setConfirmDelete(true),
                },
              ]}
              subject="More actions"
              trigger={<Ellipsis size={18} aria-hidden />}
            />
          ) : null}
        </div>
      </header>

      <section className="payrun-stats">
        <button
          type="button"
          className={statusFilter === "published" ? "is-active" : undefined}
          aria-pressed={statusFilter === "published"}
          title="Show published payslips"
          onClick={() => {
            setCardFocus(null);
            setStatusFilter((current) => (current === "published" ? "all" : "published"));
          }}
        >
          <span>Employees paid</span>
          <strong>{detail.totals.paid}</strong>
        </button>
        {(
          [
            ["grossEarnings", "Gross earnings"],
            ["totalDeductions", "Deductions"],
            ["reimbursementTotal", "Reimbursements"],
            ["netPay", "Net pay"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={
              [key === "netPay" ? "is-highlight" : "", cardFocus === key ? "is-active" : ""]
                .filter(Boolean)
                .join(" ") || undefined
            }
            aria-pressed={cardFocus === key}
            title={`Show who has ${label.toLowerCase()}, largest first`}
            onClick={() => setCardFocus((current) => (current === key ? null : key))}
          >
            <span>{label}</span>
            <strong>
              <MoneyLines lines={totalsByCurrency(detail.totals, key, detail.currency)} />
            </strong>
          </button>
        ))}
      </section>

      {detail.closedMessage && canEditPayroll ? (
        <section className="payrun-callout">
          <Lock size={17} aria-hidden />
          <div>
            <strong>This payroll is closed</strong>
            <p>{detail.closedMessage}</p>
          </div>
        </section>
      ) : null}

      {stale.length > 0 ? (
        <section className="payrun-callout" role="status">
          <AlertTriangle size={17} aria-hidden />
          <div>
            <strong>{staleTitle(stale.length)}</strong>
            <p>Recalculate and review the new amounts before you finalize.</p>
            <StaleList rows={stale} />
          </div>
        </section>
      ) : null}

      {earlierDrafts ? (
        <section className="payrun-callout">
          <Info size={17} aria-hidden />
          <div>
            <strong>Finalize {earlierDrafts} first</strong>
            <p>
              Drafts are still open there. Going oldest month first lets each month's tax count the
              ones before it.
            </p>
          </div>
        </section>
      ) : null}

      {detail.missingPeople.length > 0 ? (
        <section className="payrun-callout">
          <AlertTriangle size={17} aria-hidden />
          <div>
            <strong>
              {detail.missingPeople.length}{" "}
              {detail.missingPeople.length === 1 ? "person has" : "people have"} a salary for this
              month but no payslip
            </strong>
            {!canEditPayroll ? (
              <p>Ask Finance to add them.</p>
            ) : detail.closed ? (
              <p>
                Adding someone reopens this payroll for their payslip only. Attendance and leave
                stay locked.
              </p>
            ) : null}
            <ul className="payrun-excluded-list">
              {detail.missingPeople.map((person) => (
                <li key={person.membershipId}>
                  <span>{person.name}</span>
                  {canEditPayroll ? (
                    <span className="payrun-excluded-actions">
                      <Button
                        variant="ghost"
                        className="btn-sm"
                        aria-label={`Add ${person.name}`}
                        disabled={busy}
                        onClick={() => void addMissing(person)}
                      >
                        Add
                      </Button>
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {detail.anniversaries.length > 0 ? (
        <section className="payrun-callout">
          <Gift size={17} aria-hidden />
          <div>
            <strong>
              {detail.anniversaries.length}{" "}
              {detail.anniversaries.length === 1 ? "person reaches" : "people reach"} a work
              anniversary in {detail.label}
            </strong>
            <ul className="payrun-excluded-list">
              {detail.anniversaries.map((row) => (
                <li key={`${row.membershipId}-${row.months}`}>{anniversaryLine(row)}</li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {detail.excluded.length > 0 ? (
        <section className="payrun-callout">
          <AlertTriangle size={17} aria-hidden />
          <div>
            <strong>
              {detail.excluded.length} employee{detail.excluded.length === 1 ? " has" : "s have"} no
              payslip this month
            </strong>
            <p>
              Fix each one below, then recalculate drafts to include them.{" "}
              <button type="button" onClick={() => setShowExcluded((open) => !open)}>
                {showExcluded ? "Hide" : "Show"} who
              </button>
            </p>
            {showExcluded ? (
              <ul className="payrun-excluded-list">
                {detail.excluded.map((row) => (
                  <li key={row.membershipId}>
                    <span>
                      <strong>{row.name}</strong>
                      {row.employeeNumber ? ` (${row.employeeNumber})` : ""} — {row.reason}
                    </span>
                    <span className="payrun-excluded-actions">
                      {canAssignSalary ? (
                        <Link
                          className="btn ghost btn-sm"
                          to={`${orgPath(orgSlug, "payroll")}?assign=${encodeURIComponent(row.membershipId)}&returnTo=${encodeURIComponent(location.pathname + location.search)}`}
                        >
                          Assign salary
                        </Link>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </section>
      ) : null}

      <div className="payrun-toolbar">
        <div className="payrun-filters" role="tablist" aria-label="Payslip status">
          {STATUS_FILTERS.map((filter) => {
            const count = filter === "all" ? detail.payslips.length : counts[filter];
            return (
              <button
                key={filter}
                type="button"
                role="tab"
                aria-selected={statusFilter === filter}
                className={statusFilter === filter ? "is-active" : ""}
                onClick={() => setStatusFilter(filter)}
              >
                {filter === "all" ? "All" : STATUS_LABEL[filter]} <span>{count}</span>
              </button>
            );
          })}
        </div>
        <SearchField
          containerClassName="payrun-search"

          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search name, code or department"
          aria-label="Search payslips"
        />
      </div>

      {selectedRows.length > 0 ? (
        <div className="payrun-bulkbar">
          <span>
            {selectedRows.length} selected
            <button type="button" onClick={() => setSelected(new Set())}>
              Clear
            </button>
          </span>
          <div>
            {canExport ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setBulkDownloadSelection(selectedRows.map((r) => r.id));
                  setBulkDownloadOpen(true);
                }}
                disabled={downloading === "run_bulk"}
              >
                <Download size={15} aria-hidden /> Download payslips ({selectedRows.length})
              </Button>
            ) : null}
            {selectionActions.length === 0 ? (
              canEdit && !canExport ? (
                <em>No action applies to every selected payslip.</em>
              ) : null
            ) : (
              selectionActions.map((action) => (
                <Button
                  key={action}
                  variant={action === "publish" || action === "finalize" ? "primary" : "ghost"}
                  onClick={() =>
                    void askAction(
                      action,
                      selectedRows.map((row) => row.id),
                    )
                  }
                  disabled={busy}
                >
                  {ACTION_LABEL[action]}
                </Button>
              ))
            )}
          </div>
        </div>
      ) : null}

      <PagedTable
        items={visibleRows}
        resetKey={`${statusFilter}|${cardFocus}|${search}|${showReimbursements}`}
        itemLabel="payslips"
        className="payrun-table-wrap payrun-breakdown-wrap"
      >
        {(pageRows) => (
          <table className="payrun-table payrun-table--breakdown data-table">
            <thead>
              <tr>
                {canSelect ? (
                  <th className="payrun-check">
                    <input
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                      disabled={selectableRows.length === 0}
                      aria-label="Select all"
                    />
                  </th>
                ) : null}
                <th className="payrun-person-column">Employee</th>
                <th className="num payrun-breakdown-secondary">Paid days</th>
                <th className="num payrun-breakdown-secondary">Gross</th>
                <th className="num payrun-breakdown-secondary">Deductions</th>
                {showReimbursements ? (
                  <th className="num payrun-breakdown-secondary payrun-breakdown-reimbursements">
                    Reimbursements
                  </th>
                ) : null}
                <th className="num payrun-breakdown-net">Net pay</th>
                <th className="payrun-breakdown-status">Status</th>
                <th className="payrun-chevron" aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={(canSelect ? 9 : 8) - (showReimbursements ? 0 : 1)}
                    className="payrun-none"
                  >
                    {detail.payslips.length === 0
                      ? "Nobody has a payslip in this payroll yet."
                      : "No payslips match these filters."}
                  </td>
                </tr>
              ) : (
                pageRows.map((row) => {
                  const lop = row.unpaidLeaveDays + row.manualLopDays;
                  const warn = row.notes.some(
                    (note) =>
                      note.code === "negative_net_pay" ||
                      note.code === "arrears_outdated" ||
                      note.code === "payroll_deduction_failed" ||
                      note.code === "professional_tax_state_missing",
                  );
                  const paidDays = (
                    <>
                      {formatDays(row.paidDays)}
                      <span className="payrun-of"> / {row.daysInPeriod}</span>
                      {lop > 0 ? <span className="payrun-lop">{formatDays(lop)} LOP</span> : null}
                      {row.extraDays > 0 ? (
                        <span className="payrun-lop">+{formatDays(row.extraDays)} extra</span>
                      ) : null}
                    </>
                  );
                  const gross = formatPayslipMoney(row.grossEarnings, row.currency);
                  const deductions = formatPayslipMoney(row.totalDeductions, row.currency);
                  const reimbursements = row.reimbursementTotal
                    ? formatPayslipMoney(row.reimbursementTotal, row.currency)
                    : "—";
                  const status = (
                    <div className="payrun-breakdown-status-content">
                      <span className={`payrun-status is-${row.status}`}>
                        {STATUS_LABEL[row.status]}
                        {staleIds.has(row.id) ? (
                          <span
                            className="payrun-stale"
                            role="img"
                            aria-label="Out of date"
                            title="Out of date"
                          >
                            <RefreshCw size={11} aria-hidden />
                          </span>
                        ) : null}
                      </span>
                      {row.notes.length ? (
                        <span
                          className={`payrun-note-dot${warn ? " is-danger" : ""}`}
                          title={row.notes.map((note) => note.message).join("\n")}
                        >
                          <Info size={13} aria-hidden />
                        </span>
                      ) : null}
                    </div>
                  );
                  return (
                    <tr
                      key={row.id}
                      className={`is-clickable${selected.has(row.id) ? " is-selected" : ""}`}
                      onClick={() => void openSlip(row.id)}
                    >
                      {canSelect ? (
                        <td className="payrun-check" onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={selected.has(row.id)}
                            onChange={() => toggleOne(row.id)}
                            disabled={!canExport && row.status === "published"}
                            aria-label={`Select ${row.employee.name}`}
                          />
                        </td>
                      ) : null}
                      <td>
                        <div className="payrun-person">
                          <strong>{row.employee.name}</strong>
                          <span>
                            {[row.employee.employeeNumber, row.employee.department]
                              .filter(Boolean)
                              .join(" · ") || "—"}
                          </span>
                          {row.finalSettlement ? (
                            <span>
                              Full and final settlement · Last working day{" "}
                              {formatShortDate(row.employee.lastWorkingDay)}
                            </span>
                          ) : null}
                        </div>
                        <CompactTableDetails
                          items={[
                            { label: "Paid days", value: paidDays },
                            { label: "Gross pay", value: gross },
                            { label: "Deductions", value: deductions },
                            ...(showReimbursements
                              ? [{ label: "Reimbursements", value: reimbursements }]
                              : []),
                            {
                              label: "Status",
                              value: status,
                              className: "payrun-breakdown-status-detail",
                            },
                          ]}
                        />
                      </td>
                      <td className="num payrun-breakdown-secondary">{paidDays}</td>
                      <td className="num payrun-breakdown-secondary">{gross}</td>
                      <td className="num payrun-breakdown-secondary">{deductions}</td>
                      {showReimbursements ? (
                        <td className="num payrun-breakdown-secondary">{reimbursements}</td>
                      ) : null}
                      <td
                        className={`num payrun-breakdown-net payrun-strong${warn ? " payrun-negative" : ""}`}
                      >
                        {formatPayslipMoney(row.netPay, row.currency)}
                      </td>
                      <td className="payrun-breakdown-status">{status}</td>
                      <td className="payrun-chevron">
                        {slipLoadingId === row.id ? (
                          <span className="payrun-spinner" aria-label="Opening" />
                        ) : (
                          <button
                            type="button"
                            className="payrun-icon-btn"
                            aria-label={"Open payslip for " + row.employee.name}
                            onClick={(event) => {
                              event.stopPropagation();
                              void openSlip(row.id);
                            }}
                          >
                            <ChevronRight size={16} aria-hidden />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </PagedTable>

      {slip
        ? createPortal(
            <div className="payrun-drawer-overlay" onClick={closeSlip}>
              <aside
                className="payrun-drawer is-payslip-sheet"
                role="dialog"
                aria-modal="true"
                aria-label={`${slip.documentTitle} for ${slip.employee.name}`}
                onClick={(event) => event.stopPropagation()}
              >
                <PayslipDrawerHeader
                  slip={slip}
                  onDownload={() => void downloadSlip(slip.id)}
                  downloading={downloading === slip.id}
                  onClose={closeSlip}
                />

                <div className="payrun-drawer-body">
                  {slip.status === "skipped" && slip.skipReason ? (
                    <p className="payrun-skip-reason">Skipped: {slip.skipReason}</p>
                  ) : null}

                  {slipEditable ? (
                    <section className="payrun-edit payrun-adjust">
                      <button
                        type="button"
                        className="payrun-adjust-head"
                        aria-expanded={adjustOpen}
                        aria-controls="payrun-adjust-body"
                        onClick={() => setAdjustOpen((open) => !open)}
                      >
                        <h3>Days and one-off items</h3>
                        <ChevronDown size={16} aria-hidden className="payrun-adjust-chevron" />
                      </button>
                      {!adjustOpen ? (
                        <div className="payrun-adjust-summary">
                          {adjustDirty ? <span className="is-unsaved">Unsaved changes</span> : null}
                          {slip.manualLopDays > 0 ? (
                            <span>
                              <b>{formatDays(slip.manualLopDays)}</b> loss-of-pay day
                              {slip.manualLopDays === 1 ? "" : "s"}
                            </span>
                          ) : null}
                          {slip.extraDays > 0 ? (
                            <span>
                              <b>{formatDays(slip.extraDays)}</b> extra day
                              {slip.extraDays === 1 ? "" : "s"}
                            </span>
                          ) : null}
                          {slip.adjustments
                            .filter((entry) => !excludedPfAdjustments.includes(entry))
                            .map((entry) => (
                              <span key={entry.id}>
                                {entry.label} {formatMoney(entry.amount, slip.currency)}
                              </span>
                            ))}
                          {!adjustDirty &&
                          !slip.manualLopDays &&
                          !slip.extraDays &&
                          !slip.adjustments.length ? (
                            <p className="payrun-hint">
                              Loss-of-pay days, extra days, bonuses and other one-off items.
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div id="payrun-adjust-body" className="payrun-adjust-body">
                          <div className="payrun-adjust-group">
                            <h4>Days</h4>
                            <p className="payrun-hint">
                              Change only if attendance missed something. Approved unpaid leave (
                              {formatDays(slip.unpaidLeaveDays)} day
                              {slip.unpaidLeaveDays === 1 ? "" : "s"}) is already counted.
                            </p>
                            {(
                              [
                                [
                                  "Loss-of-pay days",
                                  "Absences not recorded as leave",
                                  lopDraft,
                                  setLopDraft,
                                  lopDirty,
                                ],
                                [
                                  "Extra days worked",
                                  `Paid at monthly pay ÷ ${slip.daysInPeriod}`,
                                  extraDaysDraft,
                                  setExtraDaysDraft,
                                  extraDaysDirty,
                                ],
                              ] as const
                            ).map(([label, help, draft, setDraft, dirty]) => (
                              <div className="payrun-adjust-line" key={label}>
                                <span className="payrun-adjust-label">
                                  {label}
                                  <small>{help}</small>
                                </span>
                                {dirty ? (
                                  <span className="payrun-adjust-state is-unsaved">Not saved</span>
                                ) : parseDays(draft) > 0 ? (
                                  <span className="payrun-adjust-state is-saved">Applied</span>
                                ) : null}
                                <span className="payrun-adjust-stepper">
                                  <button
                                    type="button"
                                    aria-label={`Fewer ${label.toLowerCase()}`}
                                    disabled={busy}
                                    onClick={() => stepDays(draft, setDraft, -0.5)}
                                  >
                                    −
                                  </button>
                                  <input
                                    type="number"
                                    min={0}
                                    max={31}
                                    step={0.5}
                                    value={draft}
                                    aria-label={label}
                                    disabled={busy}
                                    onChange={(event) => setDraft(event.target.value)}
                                    placeholder="0"
                                  />
                                  <button
                                    type="button"
                                    aria-label={`More ${label.toLowerCase()}`}
                                    disabled={busy}
                                    onClick={() => stepDays(draft, setDraft, 0.5)}
                                  >
                                    +
                                  </button>
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="payrun-adjust-group">
                            <h4>Items</h4>
                            <p className="payrun-hint">
                              For this month, or repeated for a set number of months. Regular pay
                              belongs in Salary Structure.
                            </p>
                            {[
                              ...slip.adjustments
                                .filter((entry) => !excludedPfAdjustments.includes(entry))
                                .map((entry) => ({
                                  ...withStagedEdit(
                                    entry,
                                    itemEdits[entry.id],
                                    Boolean(slip.finalSettlement),
                                  ),
                                  pending: itemRemovals.includes(entry.id)
                                    ? ("removed" as const)
                                    : itemEdits[entry.id]
                                      ? ("changed" as const)
                                      : null,
                                })),
                              ...itemAdds.map((entry) => ({ ...entry, pending: "new" as const })),
                            ].map((entry) => (
                              <div
                                className={`payrun-adjust-item${entry.pending === "removed" ? " is-removed" : ""}`}
                                key={entry.id}
                                id={`payrun-adjust-item-${entry.id}`}
                              >
                                <span className={`payrun-adjust-kind is-${entry.kind}`}>
                                  {entry.kind === "earning"
                                    ? "Extra pay"
                                    : entry.kind === "deduction"
                                      ? "Deduction"
                                      : "Reimbursement"}
                                </span>
                                <span className="payrun-adjust-label">
                                  {entry.label}
                                  {"repeat" in entry && entry.repeat ? (
                                    <span className="payrun-adjust-repeat">
                                      {" "}
                                      · {repeatLabel(entry.repeat)}
                                    </span>
                                  ) : "months" in entry && entry.months ? (
                                    <span className="payrun-adjust-repeat">
                                      {" "}
                                      · {entry.months} months
                                    </span>
                                  ) : null}
                                </span>
                                {entry.pending ? (
                                  <span className="payrun-adjust-state is-unsaved">
                                    {entry.pending === "removed"
                                      ? stopPlans.includes(entry.id)
                                        ? "Will stop"
                                        : "repeat" in entry && entry.repeat
                                          ? "Skipped this month"
                                          : "Will be removed"
                                      : "Not saved"}
                                  </span>
                                ) : null}
                                <strong>{formatMoney(entry.amount, slip.currency)}</strong>
                                {entry.pending === "removed" ? (
                                  <button
                                    type="button"
                                    className="payrun-adjust-undo"
                                    onClick={() => undoRemoval(entry.id)}
                                    disabled={busy}
                                  >
                                    Undo
                                  </button>
                                ) : (
                                  <span className="payrun-row-actions">
                                    <button
                                      type="button"
                                      className="payrun-remove"
                                      onClick={() => editAdjustment(entry)}
                                      disabled={busy}
                                      aria-label={`Edit ${entry.label}`}
                                    >
                                      <Pencil size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      className="payrun-remove"
                                      onClick={() => stageRemoval(entry.id)}
                                      disabled={busy}
                                      aria-label={`Remove ${entry.label}`}
                                    >
                                      <X size={13} />
                                    </button>
                                  </span>
                                )}
                              </div>
                            ))}
                            {itemFormOpen ? (
                              <div className="payrun-adjust-form">
                                <div
                                  className="payrun-adjust-kinds"
                                  role="radiogroup"
                                  aria-label="Item type"
                                >
                                  {(
                                    [
                                      ["reimbursement", "Reimbursement"],
                                      ["earning", "Extra pay"],
                                      ["deduction", "Deduction"],
                                    ] as const
                                  ).map(([kind, label]) => (
                                    <button
                                      key={kind}
                                      type="button"
                                      role="radio"
                                      aria-checked={adjustment.kind === kind}
                                      className={adjustment.kind === kind ? "is-active" : ""}
                                      disabled={
                                        busy || (kind === "reimbursement" && Boolean(editingRepeat))
                                      }
                                      onClick={() =>
                                        setAdjustment((current) =>
                                          current.kind === kind
                                            ? current
                                            : { ...current, kind, label: "" },
                                        )
                                      }
                                    >
                                      {label}
                                    </button>
                                  ))}
                                </div>
                                <div className="payrun-edit-row payrun-edit-adjustment-row">
                                  <label
                                    className="payrun-field payrun-field-grow"
                                    htmlFor="payrun-adjustment-name"
                                  >
                                    <span>Name</span>
                                    {isReimbursement ? (
                                      <input
                                        id="payrun-adjustment-name"
                                        type="text"
                                        maxLength={120}
                                        value={adjustment.label}
                                        disabled={busy}
                                        placeholder="e.g. Travel to client site"
                                        onChange={(event) =>
                                          setAdjustment((current) => ({
                                            ...current,
                                            label: event.target.value,
                                          }))
                                        }
                                      />
                                    ) : (
                                      <Select
                                        id="payrun-adjustment-name"
                                        value={adjustment.label}
                                        onChange={(label) =>
                                          setAdjustment((current) => ({ ...current, label }))
                                        }
                                        options={adjustmentNameOptions}
                                        disabled={busy || adjustmentNameOptions.length === 0}
                                        placeholder={
                                          adjustmentComponents === null
                                            ? "Loading components…"
                                            : adjustmentComponents === "unavailable"
                                              ? "Components unavailable"
                                              : adjustmentNameOptions.length
                                                ? "Select salary component"
                                                : `No active ${adjustment.kind} components`
                                        }
                                      />
                                    )}
                                  </label>
                                  <label className="payrun-field payrun-field-amount">
                                    <span>
                                      {editingRepeat || (canSetMonths && adjustment.months > 1)
                                        ? "Per month"
                                        : "Amount"}
                                    </span>
                                    <input
                                      ref={adjustmentAmountRef}
                                      type="number"
                                      min={0}
                                      step="0.01"
                                      value={adjustment.amount}
                                      disabled={busy}
                                      onChange={(event) =>
                                        setAdjustment((current) => ({
                                          ...current,
                                          amount: event.target.value,
                                        }))
                                      }
                                      placeholder="0"
                                    />
                                  </label>
                                  {canSetMonths ? (
                                    <div className="payrun-field payrun-months">
                                      <span id="payrun-months-label">Months</span>
                                      <span
                                        className="payrun-adjust-stepper"
                                        role="group"
                                        aria-labelledby="payrun-months-label"
                                      >
                                        <button
                                          type="button"
                                          aria-label="One month fewer"
                                          disabled={busy || adjustment.months <= minMonths}
                                          onClick={() =>
                                            setAdjustment((current) => ({
                                              ...current,
                                              months: Math.max(minMonths, current.months - 1),
                                            }))
                                          }
                                        >
                                          −
                                        </button>
                                        <input
                                          type="number"
                                          min={minMonths}
                                          max={MAX_REPEAT_MONTHS}
                                          step={1}
                                          aria-labelledby="payrun-months-label"
                                          value={adjustment.months}
                                          disabled={busy}
                                          onChange={(event) => {
                                            const months = Math.trunc(Number(event.target.value));
                                            setAdjustment((current) => ({
                                              ...current,
                                              months: Number.isFinite(months)
                                                ? Math.min(MAX_REPEAT_MONTHS, Math.max(1, months))
                                                : 1,
                                            }));
                                          }}
                                          // On blur, so typing 12 is not cut short at 1.
                                          onBlur={() =>
                                            setAdjustment((current) => ({
                                              ...current,
                                              months: Math.max(minMonths, current.months),
                                            }))
                                          }
                                        />
                                        <button
                                          type="button"
                                          aria-label="One month more"
                                          disabled={busy || adjustment.months >= MAX_REPEAT_MONTHS}
                                          onClick={() =>
                                            setAdjustment((current) => ({
                                              ...current,
                                              months: Math.min(
                                                MAX_REPEAT_MONTHS,
                                                current.months + 1,
                                              ),
                                            }))
                                          }
                                        >
                                          +
                                        </button>
                                      </span>
                                    </div>
                                  ) : null}
                                  <div className="payrun-edit-actions">
                                    <Button
                                      className="btn-sm"
                                      onClick={stageAdjustment}
                                      disabled={
                                        busy || !selectedAdjustment || selectedAdjustment.disabled
                                      }
                                    >
                                      {editingAdjustment ? "Update" : "Add"}
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      className="btn-sm"
                                      onClick={cancelEditAdjustment}
                                      disabled={busy}
                                    >
                                      Cancel
                                    </Button>
                                  </div>
                                </div>
                                {adjustmentComponents === "unavailable" ? (
                                  <div className="payrun-edit-row">
                                    <p className="payrun-hint" role="status">
                                      Could not load salary components.
                                    </p>
                                    <Button
                                      variant="ghost"
                                      onClick={() =>
                                        setComponentLoadAttempt((attempt) => attempt + 1)
                                      }
                                    >
                                      Retry
                                    </Button>
                                  </div>
                                ) : null}
                                <p className="payrun-hint">
                                  {adjustment.kind === "reimbursement"
                                    ? "Paying back money the employee spent. Shown under Reimbursements, not taxed, added after deductions."
                                    : adjustment.kind === "deduction"
                                      ? "Taken off this month's pay."
                                      : "Extra pay this month, such as a bonus or arrears. Counted in gross and taxed."}{" "}
                                  {isReimbursement
                                    ? "One-off, for this month only."
                                    : editingRepeat
                                      ? `Months is the total. ${minMonths} ${minMonths === 1 ? "is" : "are"} already taken, counting this payslip. Changes apply to this payslip and later ones.`
                                      : adjustment.months > 1
                                        ? `Added to this and the next ${adjustment.months - 1} payslip${adjustment.months === 2 ? "" : "s"}.${adjustment.kind === "deduction" ? " If the person leaves first, any deduction left is recovered in the full and final settlement." : ""}`
                                        : `For this month only.${canSetMonths ? " Set Months to repeat it on later payslips." : ""}`}
                                </p>
                                {!editingRepeat &&
                                adjustment.kind === "earning" &&
                                /reimburs/i.test(adjustment.label) ? (
                                  <div className="payrun-edit-row">
                                    <p className="payrun-hint payrun-hint-warning" role="status">
                                      This looks like a reimbursement. As extra pay it is taxed and
                                      counted in gross.
                                    </p>
                                    <Button
                                      variant="ghost"
                                      disabled={busy}
                                      onClick={() =>
                                        setAdjustment((current) => ({
                                          ...current,
                                          kind: "reimbursement",
                                        }))
                                      }
                                    >
                                      Add as reimbursement
                                    </Button>
                                  </div>
                                ) : null}
                                {automaticEmployeePf && adjustment.kind === "deduction" ? (
                                  <p className="payrun-hint">
                                    Payroll already deducts employee PF for this payslip.
                                  </p>
                                ) : null}
                              </div>
                            ) : (
                              <Button
                                variant="ghost"
                                className="payrun-adjust-add"
                                disabled={busy}
                                onClick={() => {
                                  setAdjustment(emptyAdjustment);
                                  setEditingAdjustment(null);
                                  setItemFormOpen(true);
                                }}
                              >
                                <Plus size={15} aria-hidden /> Add item
                              </Button>
                            )}
                            {excludedPfAdjustments.map((entry) => (
                              <div
                                key={entry.id}
                                id={`payrun-adjust-item-${entry.id}`}
                                className="payrun-edit-row"
                              >
                                <p className="payrun-hint">
                                  Excluded one-off: {entry.label} (
                                  {formatMoney(entry.amount, slip.currency)})
                                </p>
                                {itemRemovals.includes(entry.id) ? (
                                  <button
                                    type="button"
                                    className="payrun-adjust-undo"
                                    onClick={() => undoRemoval(entry.id)}
                                    disabled={busy}
                                  >
                                    Will be removed · Undo
                                  </button>
                                ) : (
                                  <Button
                                    variant="ghost"
                                    className="btn-sm"
                                    disabled={busy}
                                    onClick={() => stageRemoval(entry.id)}
                                  >
                                    Remove excluded adjustment
                                  </Button>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  ) : null}

                  <PayslipView
                    slip={slip}
                    reviewer
                    onClose={closeSlip}
                    onAdd={slipEditable ? addItem : undefined}
                    rowAmount={slipEditable ? lineAmount : undefined}
                    rowDetail={slipEditable ? lineReason : undefined}
                    rowAction={
                      slipEditable
                        ? (item) =>
                            item.source !== "adjustment" ? (
                              lineActions(item)
                            ) : item.sourceId && itemRemovals.includes(item.sourceId) ? (
                              <button
                                type="button"
                                className="payrun-adjust-undo payslip-line-undo"
                                onClick={() => item.sourceId && undoRemoval(item.sourceId)}
                                disabled={busy}
                                aria-label={`Undo removing ${item.label}`}
                              >
                                Undo
                              </button>
                            ) : (
                              <span className="payrun-row-actions">
                                <button
                                  type="button"
                                  className="payrun-remove"
                                  onClick={() => {
                                    const saved = slip.adjustments.find(
                                      (entry) => entry.id === item.sourceId,
                                    );
                                    if (!saved) return;
                                    editAdjustment(
                                      withStagedEdit(
                                        saved,
                                        itemEdits[saved.id],
                                        Boolean(slip.finalSettlement),
                                      ),
                                    );
                                  }}
                                  disabled={busy}
                                  aria-label={`Edit ${item.label}`}
                                >
                                  <Pencil size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="payrun-remove"
                                  onClick={() => item.sourceId && removeFromLine(item.sourceId)}
                                  disabled={busy}
                                  aria-label={`Remove ${item.label}`}
                                >
                                  <X size={13} />
                                </button>
                              </span>
                            )
                        : undefined
                    }
                  />
                </div>

                {slipEditable && adjustDirty ? (
                  <footer className="payrun-drawer-foot is-unsaved">
                    <p role="status">
                      <strong>
                        {changeCount} unsaved change{changeCount === 1 ? "" : "s"}
                      </strong>
                      Only for this {slip.period.label} payslip. Pay and tax update when you save.
                    </p>
                    <Button variant="ghost" onClick={discardAdjustChanges} disabled={busy}>
                      Discard
                    </Button>
                    <Button onClick={() => void saveAdjustChanges()} disabled={busy}>
                      Save changes
                    </Button>
                  </footer>
                ) : canEdit && actionsForSelection([slip.status]).length ? (
                  <footer className="payrun-drawer-foot">
                    {actionsForSelection([slip.status]).map((action) => (
                      <Button
                        key={action}
                        variant={
                          action === "publish" || action === "finalize" ? "primary" : "ghost"
                        }
                        onClick={() => askSlipAction(action, slip.id)}
                        disabled={busy}
                      >
                        {ACTION_LABEL[action]}
                      </Button>
                    ))}
                  </footer>
                ) : null}
              </aside>
            </div>,
            document.body,
          )
        : null}

      <ConfirmDialog
        open={Boolean(pending)}
        title={pendingCopy?.title ?? ""}
        confirmLabel={
          pendingStale.length > 0
            ? "Recalculate"
            : pending
              ? `${pendingCopy?.confirm} ${pending.ids.length} payslip${pending.ids.length === 1 ? "" : "s"}`
              : ""
        }
        danger={pending?.action === "skip"}
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={
          pendingStale.length > 0
            ? async () => {
                await recalculate();
                setPending(null);
              }
            : runAction
        }
        description={
          <div className="payrun-confirm">
            {pendingStale.length > 0 ? (
              <div className="payrun-callout">
                <AlertTriangle size={17} aria-hidden />
                <div>
                  <strong>{staleTitle(pendingStale.length)}</strong>
                  <p>
                    Finalizing uses the latest details, so pay will differ from what this page
                    shows. Recalculate to review it first.
                  </p>
                  <StaleList rows={pendingStale} />
                  <Button
                    variant="ghost"
                    data-skip-autofocus
                    onClick={() => void runAction()}
                    disabled={busy}
                  >
                    Finalize anyway
                  </Button>
                </div>
              </div>
            ) : (
              <p>{pendingCopy?.body}</p>
            )}
            {pending?.action === "skip" ? (
              <label className="payrun-field">
                <span>Reason (optional)</span>
                <textarea
                  value={skipReason}
                  maxLength={500}
                  rows={2}
                  onChange={(event) => setSkipReason(event.target.value)}
                  placeholder="e.g. On unpaid sabbatical, paid outside payroll"
                />
              </label>
            ) : null}
            {showLockOption ? (
              <label className={`payrun-check-row${monthEnded ? "" : " is-disabled"}`}>
                <input
                  type="checkbox"
                  checked={monthEnded && lockPeriod}
                  disabled={!monthEnded}
                  onChange={(event) => setLockPeriod(event.target.checked)}
                />
                <span>
                  <strong>Lock leave and attendance for {detail.label}</strong>
                  <em>
                    Stops later edits from disagreeing with what was paid. People with the payroll
                    override permission can still make changes with a reason.
                  </em>
                </span>
              </label>
            ) : null}
            {pending?.action === "publish" && !detail.periodLocked && !monthEnded ? (
              <p className="payrun-hint">
                <CalendarClock size={13} aria-hidden /> You can lock this month after it ends.
              </p>
            ) : pending?.action === "publish" && !showLockOption && !detail.periodLocked ? (
              <p className="payrun-hint">
                <CalendarClock size={13} aria-hidden /> The month can be locked once every payslip
                is published or skipped.
              </p>
            ) : null}
          </div>
        }
      />

      <ConfirmDialog
        open={Boolean(repeatToRemove)}
        title={`Remove ${repeatToRemove?.label ?? ""}?`}
        description={
          <div className="payrun-confirm">
            <p>
              {repeatToRemove?.repeat
                ? `This is month ${repeatLabel(repeatToRemove.repeat)}. ${
                    stopRepeat
                      ? "Nothing more is added on later payslips."
                      : "Skipping it moves the remaining months one month later."
                  }`
                : ""}
            </p>
            <label className="payrun-confirm-check">
              <input
                type="checkbox"
                checked={stopRepeat}
                onChange={(event) => setStopRepeat(event.target.checked)}
              />
              Stop the remaining months too
            </label>
          </div>
        }
        confirmLabel={stopRepeat ? "Stop repeating" : "Skip this month"}
        danger={stopRepeat}
        onClose={() => setRepeatToRemove(null)}
        onConfirm={() => {
          const row = repeatToRemove;
          if (!row) return;
          stageRemoval(row.id, true);
          if (stopRepeat) setStopPlans((current) => [...current, row.id]);
          setRepeatToRemove(null);
        }}
      />

      <ConfirmDialog
        open={confirmLock}
        title={`Lock ${detail.label}?`}
        description="Leave and attendance for these dates cannot be changed until you unlock them."
        confirmLabel={`Lock ${monthName}`}
        busy={busy}
        onClose={() => setConfirmLock(false)}
        onConfirm={lockMonth}
      />

      {unlocking && detail.periodLock ? (
        <UnlockPeriodModal
          lock={detail.periodLock}
          onClose={() => setUnlocking(false)}
          onUnlocked={async () => {
            await Promise.all([loadDetail(detail.id), loadRuns()]);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${detail.label} payroll?`}
        description="All draft, finalized and skipped payslips in this payroll are removed, and any reimbursements on them go back to the payout queue."
        confirmLabel="Delete payroll"
        danger
        busy={busy}
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteRun}
      />

      <ConfirmDialog
        open={bulkDownloadOpen}
        title={`Download payslips for ${detail.label}`}
        confirmLabel={
          eligibleSlips.length > 0
            ? downloading === "run_bulk"
              ? "Downloading…"
              : `Download ZIP (${eligibleSlips.length})`
            : "No eligible payslips"
        }
        confirmDisabled={eligibleSlips.length === 0}
        busy={downloading === "run_bulk"}
        onClose={() => setBulkDownloadOpen(false)}
        onConfirm={downloadRunPayslips}
        description={
          <div className="payrun-confirm">
            {eligibleSlips.length === 0 ? (
              <p className="payrun-muted">
                There are no finalized or published payslips in this selection. Only finalized and
                published payslips can be downloaded.
              </p>
            ) : (
              <p>
                <strong>{eligibleSlips.length}</strong> payslip
                {eligibleSlips.length === 1 ? "" : "s"} will be downloaded as a ZIP file.
              </p>
            )}
            {draftSlipsCount > 0 ? (
              <p
                className="payrun-hint"
                style={{ marginTop: 8, display: "flex", alignItems: "center", gap: 6 }}
              >
                <AlertTriangle size={14} aria-hidden /> {draftSlipsCount} draft payslip
                {draftSlipsCount === 1 ? " is" : "s are"} excluded (draft payslips are not final).
              </p>
            ) : null}
            {skippedSlipsCount > 0 ? (
              <p
                className="payrun-hint"
                style={{ marginTop: 4, display: "flex", alignItems: "center", gap: 6 }}
              >
                <Info size={14} aria-hidden /> {skippedSlipsCount} skipped payslip
                {skippedSlipsCount === 1 ? " is" : "s are"} excluded (skipped payslips have no pay).
              </p>
            ) : null}
          </div>
        }
      />
      {newRunModal}
    </div>
  );
}
