import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useParams, useSearchParams, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Info,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { orgPath } from "../lib/paths";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  ACTION_LABEL,
  actionsForSelection,
  downloadFromApi,
  formatDays,
  formatMoney,
  formatPayslipMoney,
  formatShortDate,
  monthHasEnded,
  openPayrollMonths,
  STAGE_LABEL,
  STATUS_LABEL,
  totalsByCurrency,
  type PayrollRun,
  type PayrollRunDetail,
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
import Select from "../ui/Select";
import SearchField from "../ui/SearchField";

type Props = { permissions: string[] };

type StatusFilter = "all" | PayslipStatus;

type PendingAction = { action: PayslipAction; ids: string[] };

type AdjustmentComponent = Pick<SalaryComponent, "name" | "componentType"> & {
  employeePf: boolean;
};
type AdjustmentDraft = Pick<PayslipAdjustment, "kind" | "label"> & { amount: string };
const emptyAdjustment: AdjustmentDraft = { kind: "earning", label: "", amount: "" };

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

export default function OrgPayrollPage({ permissions }: Props) {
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
  const [showExcluded, setShowExcluded] = useState(false);

  const [customRangeOpen, setCustomRangeOpen] = useState(false);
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
  const [editingAdjustment, setEditingAdjustment] = useState<Pick<
    PayslipAdjustment,
    "id" | "kind" | "label"
  > | null>(null);
  const [adjustmentComponents, setAdjustmentComponents] = useState<
    AdjustmentComponent[] | "unavailable" | null
  >(null);
  const [componentLoadAttempt, setComponentLoadAttempt] = useState(0);
  const slipTicket = useRef(0);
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
    if (!runId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    void loadDetail(runId);
  }, [runId, loadDetail]);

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
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not recalculate.");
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

  const editSlip = async (path: string, init: RequestInit, success: string) => {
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
      showSuccess(success);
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

  const saveExtraDays = () => {
    const value = extraDaysDraft.trim() === "" ? 0 : Number(extraDaysDraft);
    if (!Number.isFinite(value) || value < 0 || value > 31 || Math.round(value * 2) !== value * 2) {
      showError("Enter extra days in whole or half days, between 0 and 31.");
      return;
    }
    void editSlip(
      "",
      { method: "PATCH", body: JSON.stringify({ extraDays: value }) },
      "Extra days updated.",
    );
  };

  const toggleOptionalComponent = (componentId: string, excluded: boolean) => {
    void editSlip(
      `/components/${componentId}`,
      { method: "PATCH", body: JSON.stringify({ excluded }) },
      excluded ? "Switched off for this month." : "Paid this month.",
    );
  };

  const saveLop = () => {
    const value = lopDraft.trim() === "" ? 0 : Number(lopDraft);
    if (!Number.isFinite(value) || value < 0 || value > 31 || Math.round(value * 2) !== value * 2) {
      showError("Enter loss-of-pay days in whole or half days, between 0 and 31.");
      return;
    }
    void editSlip(
      "",
      { method: "PATCH", body: JSON.stringify({ manualLopDays: value }) },
      "Loss-of-pay days updated.",
    );
  };

  const addAdjustment = async () => {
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
    const ok = await editSlip(
      editingAdjustment ? `/adjustments/${editingAdjustment.id}` : "/adjustments",
      {
        method: editingAdjustment ? "PATCH" : "POST",
        body: JSON.stringify({
          kind: adjustment.kind,
          label: adjustment.label,
          amount: Math.round(amount * 100) / 100,
        }),
      },
      editingAdjustment ? "Adjustment updated." : "Adjustment added.",
    );
    if (ok) {
      setAdjustment({ kind: adjustment.kind, label: "", amount: "" });
      setEditingAdjustment(null);
    }
  };

  const editAdjustment = (item: PayslipItem) => {
    if (
      !item.sourceId ||
      (item.section !== "earning" &&
        item.section !== "deduction" &&
        item.section !== "reimbursement")
    )
      return;
    setAdjustment({ kind: item.section, label: item.label, amount: String(item.amount) });
    setEditingAdjustment({ id: item.sourceId, kind: item.section, label: item.label });
    // The form sits above the payslip lines, often scrolled out of view.
    requestAnimationFrame(() => {
      adjustmentAmountRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      adjustmentAmountRef.current?.focus({ preventScroll: true });
    });
  };

  const cancelEditAdjustment = () => {
    setAdjustment(emptyAdjustment);
    setEditingAdjustment(null);
  };

  const removeAdjustment = (id: string | null) => {
    if (!id) return;
    if (id === editingAdjustment?.id) cancelEditAdjustment();
    void editSlip(`/adjustments/${id}`, { method: "DELETE" }, "Adjustment removed.");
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

  const askAction = (action: PayslipAction, ids: string[]) => {
    if (ids.length === 0) return;
    setSkipReason("");
    setLockPeriod(true);
    setPending({ action, ids });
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
            {detail.periodLocked ? (
              <span className="payrun-locked">
                <Lock size={13} aria-hidden /> Leave and attendance locked
              </span>
            ) : null}
          </p>
        </div>
        <div className="payrun-header-actions">
          {canEdit && (counts.draft > 0 || counts.published === 0 || detail.excluded.length > 0) ? (
            <Button variant="ghost" onClick={() => void recalculate()} disabled={busy}>
              <RefreshCw size={15} aria-hidden /> Recalculate drafts
            </Button>
          ) : null}
          {canExport ? (
            <Button
              variant="ghost"
              onClick={() => void exportCsv()}
              disabled={downloading === "export"}
            >
              <FileSpreadsheet size={15} aria-hidden /> Export CSV
            </Button>
          ) : null}
          {canExport && detail.payslips.length > 0 ? (
            <Button
              variant="ghost"
              onClick={() => {
                setBulkDownloadSelection(null);
                setBulkDownloadOpen(true);
              }}
              disabled={downloading === "run_bulk"}
            >
              <Download size={15} aria-hidden /> Download payslips
            </Button>
          ) : null}
          {canDelete && counts.published === 0 ? (
            <Button
              variant="ghost"
              className="payrun-danger"
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 size={15} aria-hidden /> Delete
            </Button>
          ) : null}
          {canEdit && counts.draft > 0 ? (
            <Button onClick={() => askAction("finalize", idsWithStatus("draft"))} disabled={busy}>
              Finalize all drafts ({counts.draft})
            </Button>
          ) : canEdit && counts.finalized > 0 ? (
            <Button
              onClick={() => askAction("publish", idsWithStatus("finalized"))}
              disabled={busy}
            >
              Publish payslips ({counts.finalized})
            </Button>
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
                      <Link
                        className="btn ghost btn-sm"
                        to={orgPath(orgSlug, `people/${row.membershipId}`)}
                      >
                        Profile
                      </Link>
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
                    askAction(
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
                      note.code === "negative_net_pay" || note.code === "payroll_deduction_failed",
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
                    <section className="payrun-edit">
                      <h3>Adjust this payslip</h3>
                      <div className="payrun-edit-row payrun-edit-lop-row">
                        <label className="payrun-field">
                          <span>Extra loss-of-pay days</span>
                          <input
                            type="number"
                            min={0}
                            max={31}
                            step={0.5}
                            value={lopDraft}
                            onChange={(event) => setLopDraft(event.target.value)}
                            placeholder="0"
                          />
                        </label>
                        <Button variant="ghost" onClick={saveLop} disabled={busy}>
                          Apply
                        </Button>
                      </div>
                      <p className="payrun-hint">
                        For absences not recorded as unpaid leave. Approved unpaid leave (
                        {formatDays(slip.unpaidLeaveDays)} day
                        {slip.unpaidLeaveDays === 1 ? "" : "s"}) is already counted.
                      </p>
                      <div className="payrun-edit-row payrun-edit-lop-row">
                        <label className="payrun-field">
                          <span>Extra days worked</span>
                          <input
                            type="number"
                            min={0}
                            max={31}
                            step={0.5}
                            value={extraDaysDraft}
                            onChange={(event) => setExtraDaysDraft(event.target.value)}
                            placeholder="0"
                          />
                        </label>
                        <Button variant="ghost" onClick={saveExtraDays} disabled={busy}>
                          Apply
                        </Button>
                      </div>
                      <p className="payrun-hint">
                        Paid at this month&apos;s day rate (monthly pay ÷ {slip.daysInPeriod} days)
                        as &ldquo;Extra days pay&rdquo;.
                      </p>
                      {slip.optionalComponents?.length ? (
                        <fieldset className="payrun-edit-optional">
                          <legend>Optional components this month</legend>
                          {slip.optionalComponents.map((option) => (
                            <label key={option.componentId} className="check">
                              <input
                                type="checkbox"
                                checked={!option.excluded}
                                disabled={busy}
                                onChange={(event) =>
                                  toggleOptionalComponent(option.componentId, !event.target.checked)
                                }
                              />
                              <span>Pay {option.label} this month</span>
                            </label>
                          ))}
                        </fieldset>
                      ) : null}
                      <div className="payrun-edit-row payrun-edit-adjustment-row">
                        <label className="payrun-field payrun-field-kind">
                          <span>Type</span>
                          <Select
                            value={adjustment.kind}
                            onChange={(value) => {
                              const kind =
                                value === "deduction" || value === "reimbursement"
                                  ? value
                                  : "earning";
                              setAdjustment((current) =>
                                current.kind === kind ? current : { ...current, kind, label: "" },
                              );
                            }}
                            options={[
                              { value: "earning", label: "Earning" },
                              { value: "deduction", label: "Deduction" },
                              { value: "reimbursement", label: "Reimbursement" },
                            ]}
                            aria-label="Adjustment type"
                            disabled={busy}
                          />
                        </label>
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
                          <span>Amount</span>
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
                        <div className="payrun-edit-actions">
                          <Button
                            variant="ghost"
                            onClick={() => void addAdjustment()}
                            disabled={busy || !selectedAdjustment || selectedAdjustment.disabled}
                          >
                            {editingAdjustment ? (
                              "Save"
                            ) : (
                              <>
                                <Plus size={15} aria-hidden /> Add
                              </>
                            )}
                          </Button>
                          {editingAdjustment ? (
                            <Button variant="ghost" onClick={cancelEditAdjustment} disabled={busy}>
                              Cancel
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      {adjustmentComponents === "unavailable" ? (
                        <div className="payrun-edit-row">
                          <p className="payrun-hint" role="status">
                            Could not load salary components.
                          </p>
                          <Button
                            variant="ghost"
                            onClick={() => setComponentLoadAttempt((attempt) => attempt + 1)}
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
                        One-off amounts for this month only. Recurring pay belongs in Salary
                        Structure.
                      </p>
                      {adjustment.kind === "earning" && /reimburs/i.test(adjustment.label) ? (
                        <div className="payrun-edit-row">
                          <p className="payrun-hint payrun-hint-warning" role="status">
                            This looks like a reimbursement. As an earning it is taxed and counted
                            in gross.
                          </p>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() =>
                              setAdjustment((current) => ({ ...current, kind: "reimbursement" }))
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
                      {excludedPfAdjustments.map((entry) => (
                        <div key={entry.id} className="payrun-edit-row">
                          <p className="payrun-hint">
                            Excluded one-off: {entry.label} (
                            {formatMoney(entry.amount, slip.currency)})
                          </p>
                          <Button
                            variant="ghost"
                            disabled={busy}
                            onClick={() => removeAdjustment(entry.id)}
                          >
                            Remove excluded adjustment
                          </Button>
                        </div>
                      ))}
                    </section>
                  ) : null}

                  <PayslipView
                    slip={slip}
                    reviewer
                    onClose={closeSlip}
                    rowAction={
                      slipEditable
                        ? (item) =>
                            item.source === "adjustment" ? (
                              <span className="payrun-row-actions">
                                <button
                                  type="button"
                                  className="payrun-remove"
                                  onClick={() => editAdjustment(item)}
                                  disabled={busy}
                                  aria-label={`Edit ${item.label}`}
                                >
                                  <Pencil size={12} />
                                </button>
                                <button
                                  type="button"
                                  className="payrun-remove"
                                  onClick={() => removeAdjustment(item.sourceId)}
                                  disabled={busy}
                                  aria-label={`Remove ${item.label}`}
                                >
                                  <X size={13} />
                                </button>
                              </span>
                            ) : null
                        : undefined
                    }
                  />
                </div>

                {canEdit && actionsForSelection([slip.status]).length ? (
                  <footer className="payrun-drawer-foot">
                    {actionsForSelection([slip.status]).map((action) => (
                      <Button
                        key={action}
                        variant={
                          action === "publish" || action === "finalize" ? "primary" : "ghost"
                        }
                        onClick={() => askAction(action, [slip.id])}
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
          pending
            ? `${pendingCopy?.confirm} ${pending.ids.length} payslip${pending.ids.length === 1 ? "" : "s"}`
            : ""
        }
        danger={pending?.action === "skip"}
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={runAction}
        description={
          <div className="payrun-confirm">
            <p>{pendingCopy?.body}</p>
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
