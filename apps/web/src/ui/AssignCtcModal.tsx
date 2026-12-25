import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { describeMonths, missingMonthsText, type MissingMonth } from "../lib/payroll";
import Callout from "./Callout";
import ConfirmDialog from "./ConfirmDialog";
import {
  amountInWords,
  breakupTotals,
  COMPONENT_TYPE_INFO,
  COMPONENT_TYPE_ORDER,
  ctcStartDate,
  currencySymbol,
  firstOfNextMonthIso,
  formatAmount,
  formatCtcEmployeeDetails,
  formatDisplayDate,
  formatPayout,
  formatPlainNumber,
  linesToPreviewInputs,
  localIsoDate,
  mapTemplateLinesToForm,
  PAY_FREQUENCY_INFO,
  type Compensation,
  type CompensationLine,
  type EmployeeOption,
  type SalaryTemplate,
  professionalTaxOn,
  type ProfessionalTaxSlab,
} from "../lib/salary-structure";
import { fixedTemplateCtc } from "../lib/salary-structure-preview";
import {
  parseTdsForm,
  tdsForm,
  type TdsEstimate,
  type TdsForm,
  type TdsInfo,
} from "../lib/salary-tds";
import Select from "./Select";
import TdsFields from "./TdsFields";
import TdsSteps from "./TdsSteps";

const HIKE_SUGGESTIONS = [5, 10, 15, 20];
const REASON_SUGGESTIONS = ["New joiner", "Annual appraisal", "Promotion", "Correction"];

type PreviewState =
  | { status: "idle" }
  | { status: "loading" }
  | {
      status: "ok";
      key: string;
      lines: CompensationLine[];
      currency: string;
      replacement?: { id: string } | null;
      tds?: TdsEstimate | null;
      professionalTaxSlabs?: ProfessionalTaxSlab[] | null;
      payrollDeductions?: PayrollDeduction[];
      nextRaiseOn?: string | null;
      beforeJoining?: boolean;
      optionalComponents?: OptionalChoice[];
    }
  | { status: "error"; message: string };

/** Taken by payroll although the template does not list it. */
type PayrollDeduction = { name: string; monthlyAmount: number };

type OptionalChoice = {
  componentId: string;
  name: string;
  chosen: boolean;
  locked: boolean;
  reason?: string;
};

type Props = {
  employees: EmployeeOption[];
  templates: SalaryTemplate[];
  compensations: Compensation[];
  initialMembershipId?: string;
  reassignment?: Compensation;
  /** May add people to payrolls, closed ones included (payroll.edit). */
  canAddToPayroll: boolean;
  onClose: () => void;
  onAssigned: () => Promise<void>;
};

const roundMoney = (value: number) => Math.round(value * 100) / 100;

export default function AssignCtcModal({
  employees,
  templates,
  compensations,
  initialMembershipId,
  reassignment,
  canAddToPayroll,
  onClose,
  onAssigned,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const today = localIsoDate(new Date());
  /** A reassignment is checked against the server's date, which is in UTC. */
  const serverToday = new Date().toISOString().slice(0, 10);

  const currentFor = (membershipId: string) =>
    compensations.find((c) => c.membershipId === membershipId && c.status === "current");
  const defaultTemplateFor = (membershipId: string) => {
    const current = currentFor(membershipId);
    return (
      templates.find((t) => t.id === current?.templateId)?.id ??
      (templates.length === 1 ? templates[0]!.id : "")
    );
  };

  const [membershipId, setMembershipId] = useState(initialMembershipId ?? "");
  const [templateId, setTemplateId] = useState(() => defaultTemplateFor(initialMembershipId ?? ""));
  const [amount, setAmount] = useState(() =>
    reassignment && Number.isFinite(Number(reassignment.annualCtc)) ? reassignment.annualCtc : "",
  );
  const [effectiveFrom, setEffectiveFrom] = useState(
    reassignment?.status === "scheduled"
      ? reassignment.effectiveFrom
      : reassignment
        ? serverToday
        : ctcStartDate(compensations, initialMembershipId ?? "", today),
  );
  /** For a date before the current CTC: use the new one from then on, or only until then. */
  const [onwards, setOnwards] = useState(true);
  const [tdsInfo, setTdsInfo] = useState<TdsInfo | null>(null);
  /** Null until edited, so untouched details are left as they are saved. */
  const [tdsEdit, setTdsEdit] = useState<TdsForm | null>(null);
  const [reason, setReason] = useState(reassignment ? "Template reassignment" : "");
  const [preview, setPreview] = useState<PreviewState>({ status: "idle" });
  const [busy, setBusy] = useState(false);
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  /** Set once the salary is saved, when payrolls exist that have no payslip for this person. */
  const [missingMonths, setMissingMonths] = useState<MissingMonth[] | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  // Optional components (e.g. lunch allowance) this person gets; starts from their current salary.
  const optionalDefaultFor = (id: string) => [
    ...(currentFor(id)?.lines ?? []).flatMap((line) =>
      line.componentId ? [line.componentId] : [],
    ),
    ...(currentFor(id)?.optionalPayrollIds ?? []),
  ];
  const [optionalIds, setOptionalIds] = useState<string[]>(() =>
    optionalDefaultFor(initialMembershipId ?? ""),
  );
  const [fixedCtcByTemplate, setFixedCtcByTemplate] = useState<Record<string, number | null>>({});
  const requestId = useRef(0);
  const [movedFrom, setMovedFrom] = useState<string | null>(null);

  // Someone who moved here from another entity starts from the salary they had there.
  const firstSalaryFor = membershipId && !currentFor(membershipId) ? membershipId : "";
  useEffect(() => {
    setMovedFrom(null);
    if (!firstSalaryFor) return;
    let cancelled = false;
    void api<{ data: { annualCtc: string; fromEntity: string; firstDay: string } | null }>(
      `/api/org/payroll/compensations/moved-salary?${new URLSearchParams({ membershipId: firstSalaryFor })}`,
    )
      .then(({ data }) => {
        if (cancelled || !data) return;
        setAmount((typed) => typed || data.annualCtc);
        setEffectiveFrom(data.firstDay);
        setMovedFrom(data.fromEntity);
      })
      .catch(() => undefined); // Only a suggestion; the form works without it.
    return () => {
      cancelled = true;
    };
  }, [firstSalaryFor]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all(
      templates.map(async (t) => {
        try {
          const res = await api<{ success: true; data: SalaryTemplate }>(
            `/api/org/payroll/salary-templates/${t.id}`,
          );
          const inputs = linesToPreviewInputs(mapTemplateLinesToForm(res.data.lines), []);
          return [t.id, fixedTemplateCtc(inputs)] as const;
        } catch {
          return [t.id, null] as const;
        }
      }),
    ).then((entries) => {
      if (!cancelled) setFixedCtcByTemplate(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [templates]);

  useEffect(() => {
    if (!membershipId || !effectiveFrom) return;
    let cancelled = false;
    void api<{ success: true; data: TdsInfo | null }>(
      `/api/org/payroll/compensations/tds-details?${new URLSearchParams({ membershipId, from: effectiveFrom })}`,
    )
      .then((res) => {
        if (cancelled) return;
        setTdsInfo((known) => {
          // Amounts belong to one tax year, so they do not follow the date into another.
          if (known && known.yearLabel !== res.data?.yearLabel) setTdsEdit(null);
          return res.data;
        });
      })
      .catch((err: unknown) => {
        if (!cancelled)
          showError(err instanceof ApiError ? err.message : "Could not load the TDS details.");
      });
    return () => {
      cancelled = true;
    };
  }, [membershipId, effectiveFrom]);

  const employee = employees.find((e) => e.membershipId === membershipId);
  const personName = employee?.name ?? reassignment?.employee?.name ?? "The employee";
  const personLocked = Boolean(initialMembershipId);
  const current = membershipId ? currentFor(membershipId) : undefined;
  const currentCtc = Number((reassignment ?? current)?.annualCtc);
  const currentKnown = Number.isFinite(currentCtc) && currentCtc > 0;
  const template = templates.find((t) => t.id === templateId);
  const currency = template?.currency ?? current?.currency ?? "INR";

  const fixedCtc = templateId ? (fixedCtcByTemplate[templateId] ?? null) : null;
  const typed = Number(amount);
  const annualCtc =
    fixedCtc ??
    (amount.trim() !== "" && Number.isFinite(typed) && typed > 0 ? roundMoney(typed) : 0);
  const showTds = Boolean(tdsInfo && template?.currency === "INR");
  const tdsHidden = Boolean(tdsInfo?.saved && !tdsInfo.details && !tdsEdit);
  const tdsShown = tdsEdit ?? tdsForm(tdsInfo?.details ?? null);
  const tdsParsed = showTds && tdsEdit ? parseTdsForm(tdsEdit) : null;
  const tdsError = tdsParsed && "error" in tdsParsed ? tdsParsed.error : null;
  const salaryTds = tdsParsed && "details" in tdsParsed ? tdsParsed.details : undefined;
  const canMoveDate = reassignment?.status !== "scheduled";
  const dateError =
    reassignment &&
    canMoveDate &&
    (effectiveFrom < reassignment.effectiveFrom || effectiveFrom > serverToday)
      ? `Choose a date from ${formatDisplayDate(reassignment.effectiveFrom)} to today.`
      : null;
  const backdated = Boolean(
    !reassignment && current && effectiveFrom && effectiveFrom < current.effectiveFrom,
  );
  const replaceLater = backdated && onwards;
  const canPreview = Boolean(
    membershipId && templateId && annualCtc > 0 && effectiveFrom && !dateError && !tdsError,
  );
  const previewKey = JSON.stringify([
    membershipId,
    templateId,
    annualCtc,
    effectiveFrom,
    replaceLater,
    optionalIds,
    salaryTds,
  ]);
  const readyPreview = preview.status === "ok" && preview.key === previewKey ? preview : null;
  const replacement = readyPreview?.replacement;

  const employeeOptions = useMemo(
    () =>
      employees.map((e) => {
        const detail = formatCtcEmployeeDetails(e.department, e.employeeNumber);
        const hasCtc = compensations.some((c) => c.membershipId === e.membershipId);
        return {
          value: e.membershipId,
          label: `${e.name}${detail ? ` — ${detail}` : ""}${hasCtc ? "" : " (no CTC yet)"}`,
        };
      }),
    [employees, compensations],
  );

  useEffect(() => {
    if (!canPreview) {
      requestId.current += 1;
      setPreview({ status: "idle" });
      return;
    }
    const id = ++requestId.current;
    // Keep the last breakup on screen while a new one loads, so the panel does not jump.
    setPreview((shown) => (shown.status === "ok" ? shown : { status: "loading" }));
    const timer = window.setTimeout(() => {
      void api<{
        success: true;
        data: {
          currency: string;
          lines: CompensationLine[];
          replacement?: { id: string } | null;
          tds?: TdsEstimate | null;
          professionalTaxSlabs?: ProfessionalTaxSlab[] | null;
          payrollDeductions?: PayrollDeduction[];
          nextRaiseOn?: string | null;
          beforeJoining?: boolean;
          optionalComponents?: OptionalChoice[];
        };
      }>("/api/org/payroll/compensations/preview", {
        method: "POST",
        body: JSON.stringify({
          membershipId,
          templateId,
          annualCtc,
          effectiveFrom,
          replaceLater,
          optionalComponentIds: optionalIds,
          salaryTds,
        }),
      })
        .then((res) => {
          if (id !== requestId.current) return;
          setPreview({ status: "ok", key: previewKey, ...res.data });
        })
        .catch((err: unknown) => {
          if (id !== requestId.current) return;
          setPreview({
            status: "error",
            message: err instanceof Error ? err.message : "Could not calculate the breakup.",
          });
        });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [canPreview, membershipId, templateId, annualCtc, effectiveFrom, previewKey, previewAttempt]);

  const pickEmployee = (value: string) => {
    setPreview({ status: "idle" });
    setTdsInfo(null);
    setTdsEdit(null);
    // The filled-in salary and date belong to the person chosen before.
    if (movedFrom) setAmount("");
    setEffectiveFrom(ctcStartDate(compensations, value, today));
    setMembershipId(value);
    setOptionalIds(optionalDefaultFor(value));
    setTemplateId(defaultTemplateFor(value));
    setReason((r) => r || (currentFor(value) ? "" : "New joiner"));
  };

  const applyHike = (percent: number) => {
    setAmount(String(Math.round(currentCtc * (1 + percent / 100))));
  };

  const submit = async () => {
    if (!readyPreview) return;
    setBusy(true);
    try {
      const res = await api<{
        success: true;
        data: { status: "current" | "historical" | "scheduled" };
        warning?: { message: string };
        missingMonths: MissingMonth[];
      }>("/api/org/payroll/compensations", {
        method: "POST",
        body: JSON.stringify({
          membershipId,
          templateId,
          annualCtc,
          effectiveFrom,
          changeReason: reason.trim() || null,
          confirm: true,
          salaryTds,
          optionalComponentIds: optionalIds,
          replaceVersionId: replacement?.id,
          reassignVersionId: reassignment?.id,
          replaceLater,
        }),
      });
      const saved = replacement
        ? `CTC corrected from ${formatDisplayDate(effectiveFrom)}.`
        : res.data.status === "historical"
          ? `Backdated CTC saved for ${employee?.name ?? "the employee"} from ${formatDisplayDate(effectiveFrom)}. Later CTC versions remain unchanged.`
          : res.data.status === "scheduled"
            ? `CTC scheduled for ${employee?.name ?? "the employee"} from ${formatDisplayDate(effectiveFrom)}.`
            : `CTC saved for ${employee?.name ?? "the employee"} from ${formatDisplayDate(effectiveFrom)}.`;
      showSuccess(res.warning ? `${saved} ${res.warning.message}` : saved);
      await onAssigned();
      if (res.missingMonths.length === 0) {
        onClose();
        return;
      }
      setConfirmReplacement(false);
      setMissingMonths(res.missingMonths);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save CTC.");
      if (
        err instanceof ApiError &&
        (err.code === "replacement_changed" || err.code === "effective_date_invalid")
      ) {
        setConfirmReplacement(false);
        setPreview({ status: "idle" });
        setPreviewAttempt((attempt) => attempt + 1);
      }
    } finally {
      setBusy(false);
    }
  };

  const addToPayroll = async () => {
    setBusy(true);
    try {
      const res = await api<{ success: true; data: { added: MissingMonth[] } }>(
        "/api/org/payroll/runs/add-missing",
        { method: "POST", body: JSON.stringify({ membershipId }) },
      );
      const added = describeMonths(res.data.added.map((row) => row.month));
      showSuccess(
        added
          ? `${personName} added to ${added}. Review the new drafts in Payroll, oldest month first.`
          : `${personName} is already in every payroll.`,
      );
      onClose();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not add them to payroll.");
    } finally {
      setBusy(false);
    }
  };

  const shownPreview = preview.status === "ok" ? preview : null;
  const monthlyTds = shownPreview?.tds?.working?.amount ?? 0;
  const totals = shownPreview ? breakupTotals(shownPreview.lines) : null;
  const taxSlabs = shownPreview?.professionalTaxSlabs;
  const monthlyPt = taxSlabs && totals ? professionalTaxOn(taxSlabs, totals.monthly.earnings) : 0;
  const payrollDeductions = shownPreview?.payrollDeductions ?? [];
  const monthlyPayrollOnly = payrollDeductions.reduce((sum, item) => sum + item.monthlyAmount, 0);
  const employerCosts = shownPreview
    ? shownPreview.lines.filter(
        (line) => line.componentType === "employer_contribution" && Number(line.annualAmount) > 0,
      )
    : [];
  const money = (value: number) => formatAmount(value, shownPreview?.currency ?? currency);
  const change = currentKnown && annualCtc > 0 ? annualCtc - currentCtc : null;
  const words = annualCtc > 0 ? amountInWords(annualCtc, currency) : "";
  const nextMonth = firstOfNextMonthIso();

  if (missingMonths) {
    const { title, reopens } = missingMonthsText(personName, missingMonths);
    return (
      <div className="salary-modal-overlay" role="presentation">
        <div
          className="salary-modal-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="sal-missing-title"
        >
          <div className="salary-modal-header">
            <h2 id="sal-missing-title">CTC saved</h2>
          </div>
          <Callout title={title} dismissible={false}>
            {canAddToPayroll ? reopens : "Ask Finance to add them in Payroll."}
          </Callout>
          <div className="salary-modal-actions">
            <button
              type="button"
              className="salary-modal-cancel-btn"
              disabled={busy}
              autoFocus={!canAddToPayroll}
              onClick={onClose}
            >
              {canAddToPayroll ? "Not now" : "Close"}
            </button>
            {canAddToPayroll ? (
              <button
                type="button"
                className="salary-modal-save-btn"
                disabled={busy}
                autoFocus
                onClick={() => void addToPayroll()}
              >
                {busy
                  ? "Adding…"
                  : missingMonths.length === 1
                    ? "Add to this month"
                    : "Add to these months"}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="salary-modal-overlay" role="presentation">
      <div
        className="salary-modal-dialog sal-builder sal-assign"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sal-assign-title"
      >
        <div className="salary-modal-header">
          <div>
            <h2 id="sal-assign-title">
              {reassignment ? "Reassign salary template" : current ? "Revise CTC" : "Assign CTC"}
            </h2>
            <p className="salary-modal-subtitle">
              {personLocked
                ? "Choose the template, the new yearly CTC and when it starts."
                : "Pick the person, a salary template and their yearly CTC."}{" "}
              Check the salary breakup before you save.
            </p>
          </div>
          <button type="button" className="salary-modal-close" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>

        <div className="sal-builder-body">
          <div className="sal-builder-main">
            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">1</span>
                <div>
                  <h3>Employee</h3>
                </div>
              </div>
              {personLocked ? (
                <div className="sal-person-card">
                  <strong>
                    {employee?.name ??
                      reassignment?.employee?.name ??
                      current?.employee?.name ??
                      "Employee"}
                  </strong>
                  <span>
                    {formatCtcEmployeeDetails(
                      employee?.department,
                      employee?.employeeNumber ??
                        reassignment?.employee?.employeeNumber ??
                        current?.employee?.employeeNumber,
                    )}
                  </span>
                </div>
              ) : (
                <Select
                  value={membershipId}
                  onChange={pickEmployee}
                  options={employeeOptions}
                  placeholder={employees.length ? "Search employee by name" : "Loading employees…"}
                  searchable
                  aria-label="Employee"
                />
              )}
              {employee ? (
                current ? (
                  <div className="sal-current">
                    <span>Current CTC</span>
                    <strong>{formatAmount(current.annualCtc, current.currency)} a year</strong>
                    <em>
                      {current.templateName} · since {formatDisplayDate(current.effectiveFrom)}
                    </em>
                  </div>
                ) : (
                  <p className="sal-field-note">
                    No CTC on record yet. This will be their first one.
                  </p>
                )
              ) : null}
            </section>

            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">2</span>
                <div>
                  <h3>Choose a salary template</h3>
                  <p>The template decides how the CTC is split into Basic, HRA and the rest.</p>
                </div>
              </div>
              {templates.length === 0 ? (
                <p className="sal-field-note">
                  No active templates. Create and activate one under Templates first.
                </p>
              ) : (
                <div className="sal-template-options" role="radiogroup" aria-label="Template">
                  {templates.map((t) => (
                    <label
                      key={t.id}
                      className={`sal-template-option${t.id === templateId ? " is-selected" : ""}`}
                    >
                      <input
                        type="radio"
                        name="assign-template"
                        value={t.id}
                        checked={t.id === templateId}
                        onChange={() => setTemplateId(t.id)}
                      />
                      <span className="sal-template-option-name">
                        {t.name}
                        {current?.templateId === t.id ? <em>current</em> : null}
                      </span>
                      <span className="sal-template-option-meta">
                        {t.lineCount} component{t.lineCount === 1 ? "" : "s"} · {t.currency}
                      </span>
                      {t.id in fixedCtcByTemplate ? (
                        <span
                          className={`sal-mode${fixedCtcByTemplate[t.id] !== null ? " is-fixed" : ""}`}
                        >
                          {fixedCtcByTemplate[t.id] !== null
                            ? `Fixed CTC ${formatAmount(fixedCtcByTemplate[t.id]!, t.currency)}`
                            : "Works for any CTC"}
                        </span>
                      ) : null}
                    </label>
                  ))}
                </div>
              )}
            </section>

            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">3</span>
                <div>
                  <h3>Annual CTC</h3>
                  <p>
                    {fixedCtc !== null
                      ? "This template uses only fixed amounts, so its annual CTC is predefined."
                      : "Enter the employee's total yearly cost to company."}
                  </p>
                </div>
              </div>
              {fixedCtc !== null ? (
                <div className="sal-fixed-ctc">
                  <span className="sal-label">Yearly CTC</span>
                  <strong>{formatAmount(fixedCtc, currency)}</strong>
                  {words ? <span>{words} a year</span> : null}
                  <p>
                    Set by the template. To give a different CTC, pick a template that works for any
                    CTC or change the amounts in this one.
                  </p>
                </div>
              ) : null}
              <div className="sal-amount-row" hidden={fixedCtc !== null}>
                <label className="sal-money-field">
                  <span className="sal-money-prefix">{currencySymbol(currency)}</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={1}
                    step="1"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="e.g. 600000"
                    aria-label="Annual CTC"
                  />
                  <span className="sal-money-suffix">per year</span>
                </label>
              </div>
              {movedFrom ? (
                <p className="sal-field-note">
                  Filled in from their salary in {movedFrom}. Check it before you save.
                </p>
              ) : null}
              {annualCtc > 0 && fixedCtc === null ? (
                <p className="sal-field-note">
                  {formatAmount(annualCtc, currency)} a year
                  {words ? ` (${words})` : ""}
                  {change !== null && change !== 0 ? (
                    <span className={change > 0 ? "sal-up" : "sal-down"}>
                      {" "}
                      · {change > 0 ? "+" : "−"}
                      {formatAmount(Math.abs(change), currency)} ({change > 0 ? "+" : "−"}
                      {formatPlainNumber(
                        Math.abs(Math.round((change / currentCtc) * 1000) / 10),
                        currency,
                      )}
                      %) vs current
                    </span>
                  ) : null}
                </p>
              ) : null}
              {totals && shownPreview ? (
                <div className="sal-gross">
                  <span className="sal-label" id="annual-gross-label">
                    Annual gross earnings
                  </span>
                  <output className="sal-money-field" aria-labelledby="annual-gross-label">
                    <strong>{formatAmount(totals.earnings, shownPreview.currency)}</strong>
                    <span className="sal-money-suffix">
                      {readyPreview ? "calculated" : "updating…"}
                    </span>
                  </output>
                  <p className="sal-field-note">
                    {employerCosts.length
                      ? `CTC minus ${employerCosts
                          .map(
                            (line) =>
                              `${line.componentName} ${formatAmount(line.annualAmount, shownPreview.currency)}`,
                          )
                          .join(", ")}.`
                      : "Same as the CTC, because this salary has no employer contributions."}
                    {shownPreview.tds ? " TDS is worked out on gross earnings." : ""}
                  </p>
                </div>
              ) : null}
              {currentKnown && fixedCtc === null ? (
                <div className="sal-chip-row" aria-label="Suggested raises">
                  <span className="sal-chip-label">Quick raise:</span>
                  {HIKE_SUGGESTIONS.map((pct) => {
                    const value = Math.round(currentCtc * (1 + pct / 100));
                    return (
                      <button
                        key={pct}
                        type="button"
                        className={`sal-chip${annualCtc === value ? " is-selected" : ""}`}
                        onClick={() => applyHike(pct)}
                        title={`${formatAmount(value, currency)} a year`}
                      >
                        +{pct}%
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </section>

            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">4</span>
                <div>
                  <h3>Starting from</h3>
                  <p>
                    Payroll uses this CTC from this date.
                    {current ? " Past CTCs stay in History." : ""}
                  </p>
                </div>
              </div>
              <div className="sal-amount-row">
                <input
                  type="date"
                  className="salary-form-input sal-date"
                  value={effectiveFrom}
                  readOnly={!canMoveDate}
                  min={reassignment?.effectiveFrom}
                  max={reassignment ? serverToday : undefined}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  aria-label="Effective from"
                />
                {!reassignment ? (
                  <div className="sal-chip-row">
                    <button
                      type="button"
                      className={`sal-chip${effectiveFrom === today ? " is-selected" : ""}`}
                      onClick={() => setEffectiveFrom(today)}
                    >
                      Today
                    </button>
                    <button
                      type="button"
                      className={`sal-chip${effectiveFrom === nextMonth ? " is-selected" : ""}`}
                      onClick={() => setEffectiveFrom(nextMonth)}
                    >
                      1st of next month
                    </button>
                  </div>
                ) : null}
              </div>
              {backdated && current ? (
                <>
                  <p className="sal-field-note" id="sal-backdated">
                    The current CTC starts later, on {formatDisplayDate(current.effectiveFrom)}. Use
                    the new CTC:
                  </p>
                  <div className="sal-chip-row" role="group" aria-labelledby="sal-backdated">
                    <button
                      type="button"
                      className={`sal-chip${onwards ? " is-selected" : ""}`}
                      aria-pressed={onwards}
                      onClick={() => setOnwards(true)}
                    >
                      From this date onwards
                    </button>
                    <button
                      type="button"
                      className={`sal-chip${onwards ? "" : " is-selected"}`}
                      aria-pressed={!onwards}
                      onClick={() => setOnwards(false)}
                    >
                      Only until the next CTC starts
                    </button>
                  </div>
                </>
              ) : null}
              {dateError ? (
                <p className="sal-field-note" role="alert">
                  {dateError}
                </p>
              ) : replacement ? (
                <p className="sal-field-note">
                  This corrects the CTC that already starts on this date. For a raise, choose the
                  date the raise starts.
                </p>
              ) : effectiveFrom > today ? (
                <p className="sal-field-note">
                  Scheduled: it starts on {formatDisplayDate(effectiveFrom)}.
                </p>
              ) : null}
              {readyPreview?.beforeJoining ? (
                <p className="sal-field-note">
                  This is before the joining date. Days before joining are not paid.
                </p>
              ) : null}
              {readyPreview?.nextRaiseOn ? (
                <p className="sal-field-note">
                  The CTC planned from {formatDisplayDate(readyPreview.nextRaiseOn)} stays. This one
                  ends the day before.
                </p>
              ) : null}
            </section>

            {showTds && tdsInfo ? (
              <section className="sal-step">
                <div className="sal-step-head">
                  <span className="sal-step-num">5</span>
                  <div>
                    <h3>TDS (India)</h3>
                    <p>
                      Deducted automatically from the tax slabs. Fill this in only if some pay is
                      not in Kaarya.
                    </p>
                  </div>
                </div>
                <TdsFields
                  info={tdsInfo}
                  form={tdsShown}
                  hidden={tdsHidden}
                  onChange={setTdsEdit}
                />
                {tdsError ? (
                  <p className="sal-foot-hints sal-foot-error" role="status">
                    {tdsError}
                  </p>
                ) : null}
              </section>
            ) : null}

            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">{showTds ? 6 : 5}</span>
                <div>
                  <h3>Reason (optional)</h3>
                </div>
              </div>
              <input
                className="salary-form-input"
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Annual appraisal 2026"
                aria-label="Reason"
              />
              <div className="sal-chip-row">
                {REASON_SUGGESTIONS.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    className={`sal-chip${reason === suggestion ? " is-selected" : ""}`}
                    onClick={() => setReason(suggestion)}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </section>
          </div>

          <aside className="sal-builder-side">
            <div className="sal-check">
              <div className="sal-check-head">
                <h3>Salary breakup</h3>
                <p>
                  {employee ? `${employee.name}` : "The employee"}
                  {template ? ` on ${template.name}` : ""}
                </p>
              </div>

              {preview.status === "idle" ? (
                <>
                  <ol className="sal-todo">
                    <li className={membershipId ? "is-done" : ""}>Select the employee</li>
                    <li className={templateId ? "is-done" : ""}>Choose a salary template</li>
                    <li className={annualCtc > 0 ? "is-done" : ""}>Enter the annual CTC</li>
                  </ol>
                  <p className="sal-field-note">The breakup and TDS appear here by themselves.</p>
                </>
              ) : preview.status === "loading" ? (
                <p className="sal-check-empty">Calculating…</p>
              ) : preview.status === "error" ? (
                <div className="sal-status is-error" role="status">
                  <AlertTriangle size={16} aria-hidden />
                  <span>{preview.message}</span>
                </div>
              ) : (
                <>
                  <div className="sal-status is-ok" role="status">
                    <CheckCircle2 size={16} aria-hidden />
                    <span>
                      {readyPreview
                        ? `Breakup adds up to ${formatAmount(annualCtc, currency)}.`
                        : "Updating…"}
                    </span>
                  </div>
                  {preview.optionalComponents?.length ? (
                    <fieldset className="sal-breakup-group">
                      <h4>Optional components</h4>
                      <p className="sal-field-note">
                        Tick the ones this employee has. Earnings change the balance line;
                        deductions come off take-home pay.
                      </p>
                      {preview.optionalComponents.map((choice) => (
                        <label key={choice.componentId} className="check">
                          <input
                            type="checkbox"
                            checked={choice.chosen}
                            disabled={choice.locked || !readyPreview}
                            onChange={(e) =>
                              setOptionalIds((ids) =>
                                e.target.checked
                                  ? [...ids, choice.componentId]
                                  : ids.filter((id) => id !== choice.componentId),
                              )
                            }
                          />
                          <span>
                            {choice.name}
                            {choice.reason ? (
                              <small className="sal-field-note"> {choice.reason}</small>
                            ) : null}
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  ) : null}
                  {COMPONENT_TYPE_ORDER.map((type) => {
                    const group = preview.lines.filter((l) => l.componentType === type);
                    if (!group.length) return null;
                    return (
                      <div key={type} className="sal-breakup-group">
                        <h4>{COMPONENT_TYPE_INFO[type].plural}</h4>
                        <ul>
                          {group.map((line) => (
                            <li key={line.componentName}>
                              <span>{line.componentName}</span>
                              <strong>
                                {formatPayout(
                                  line.annualAmount,
                                  line.payFrequency,
                                  preview.currency,
                                )}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                  {totals ? (
                    <div className="sal-takehome">
                      <div>
                        <span>Gross pay</span>
                        <strong>{money(totals.monthly.earnings)}</strong>
                      </div>
                      {totals.monthly.deductions > 0 ? (
                        <div>
                          <span>Deductions</span>
                          <strong>− {money(totals.monthly.deductions)}</strong>
                        </div>
                      ) : null}
                      {payrollDeductions.map((item) => (
                        <div key={item.name}>
                          <span>{item.name} (payroll only)</span>
                          <strong>− {money(item.monthlyAmount)}</strong>
                        </div>
                      ))}
                      {taxSlabs ? (
                        <div>
                          <span>Professional Tax</span>
                          <strong>− {money(monthlyPt)}</strong>
                        </div>
                      ) : null}
                      {preview.tds?.working ? (
                        <div>
                          <span>TDS (India)</span>
                          <strong>− {money(monthlyTds)}</strong>
                        </div>
                      ) : null}
                      <div className="is-net">
                        <span>
                          Est. take-home <ArrowRight size={13} aria-hidden />
                        </span>
                        <strong>
                          {money(
                            totals.monthly.takeHome - monthlyPayrollOnly - monthlyPt - monthlyTds,
                          )}
                        </strong>
                      </div>
                      <p className="sal-field-note">
                        {preview.tds?.working
                          ? `Per month, after TDS. TDS is estimated for ${preview.tds.month}.`
                          : tdsHidden
                            ? "Per month, before TDS. You can't see this person's TDS."
                            : "Per month, before income tax."}
                      </p>
                    </div>
                  ) : null}
                  {preview.tds?.working ? (
                    <div className="sal-breakup-group">
                      <h4>How TDS is worked out</h4>
                      <TdsSteps working={preview.tds.working} />
                    </div>
                  ) : null}
                  {totals?.periodic.length ? (
                    <div className="sal-periodic">
                      <p>Paid separately, not included in the monthly figures:</p>
                      <ul>
                        {totals.periodic.map((p) => (
                          <li key={p.componentName}>
                            <span>
                              {p.componentName}
                              <em>{PAY_FREQUENCY_INFO[p.payFrequency].label}</em>
                            </span>
                            <strong>
                              {p.componentType === "deduction" ? "− " : ""}
                              {money(p.annualAmount / PAY_FREQUENCY_INFO[p.payFrequency].perYear)}
                            </strong>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </aside>
        </div>

        <div className="sal-builder-foot">
          <div className="sal-foot-hints" aria-live="polite">
            {!readyPreview && canPreview ? (
              <span>You can save once the breakup is ready.</span>
            ) : null}
          </div>
          <div className="salary-modal-actions">
            <button type="button" className="salary-modal-cancel-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="salary-modal-save-btn"
              disabled={busy || !readyPreview}
              onClick={() => {
                if (replacement || replaceLater) setConfirmReplacement(true);
                else void submit();
              }}
            >
              {busy
                ? "Saving…"
                : replacement
                  ? "Replace CTC for this date"
                  : replaceLater
                    ? "Replace current CTC"
                    : reassignment
                      ? "Save reassignment"
                      : current
                        ? "Save new CTC"
                        : "Assign CTC"}
            </button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirmReplacement && Boolean(replacement || replaceLater)}
        title={replaceLater ? "Replace the current CTC?" : "Replace CTC for this date?"}
        description={`${
          replaceLater
            ? `The new CTC is used from ${formatDisplayDate(effectiveFrom)} onwards and replaces every CTC that already started after that. Replaced CTCs stay in History.`
            : `This correction applies from ${formatDisplayDate(effectiveFrom)} and will be recorded in the audit log.`
        } Any difference for a finalized month is handled through payroll arrears.`}
        confirmLabel="Replace CTC"
        busy={busy}
        onClose={() => setConfirmReplacement(false)}
        onConfirm={submit}
      />
    </div>
  );
}
