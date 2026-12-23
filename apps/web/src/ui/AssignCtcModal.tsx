import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, CheckCircle2, Eye, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import ConfirmDialog from "./ConfirmDialog";
import {
  amountInWords,
  breakupTotals,
  COMPONENT_TYPE_INFO,
  COMPONENT_TYPE_ORDER,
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
} from "../lib/salary-structure";
import { fixedTemplateCtc } from "../lib/salary-structure-preview";
import Select from "./Select";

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
      previousTdsEnrollment?: boolean;
      previousTds?: Record<"rate" | "cess" | "previousSalary" | "previousTax", number>;
      tdsAvailable?: boolean;
      tdsInTemplate?: boolean;
      optionalComponents?: OptionalChoice[];
    }
  | { status: "error"; message: string };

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
  onClose,
  onAssigned,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const today = localIsoDate(new Date());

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
  const [showPreview, setShowPreview] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(
    reassignment?.status === "scheduled"
      ? reassignment.effectiveFrom
      : reassignment
        ? new Date().toISOString().slice(0, 10)
        : today,
  );
  const initializedTds = useRef("");
  const [directTds, setDirectTds] = useState(false);
  const emptyTds = { rate: "", cess: "4", previousSalary: "0", previousTax: "0" };
  const [tds, setTds] = useState(emptyTds);
  const [reason, setReason] = useState(reassignment ? "Template reassignment" : "");
  const [preview, setPreview] = useState<PreviewState>({ status: "idle" });
  const [busy, setBusy] = useState(false);
  const [confirmReplacement, setConfirmReplacement] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  // Optional components (e.g. lunch allowance) this person gets; starts from their current salary.
  const optionalDefaultFor = (id: string) =>
    (currentFor(id)?.lines ?? []).flatMap((line) => (line.componentId ? [line.componentId] : []));
  const [optionalIds, setOptionalIds] = useState<string[]>(() =>
    optionalDefaultFor(initialMembershipId ?? ""),
  );
  const [fixedCtcByTemplate, setFixedCtcByTemplate] = useState<Record<string, number | null>>({});
  const requestId = useRef(0);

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

  const employee = employees.find((e) => e.membershipId === membershipId);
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
  const canPreview = Boolean(membershipId && templateId && annualCtc > 0 && effectiveFrom);
  const previewKey = JSON.stringify([
    membershipId,
    templateId,
    annualCtc,
    effectiveFrom,
    optionalIds,
  ]);
  const readyPreview = preview.status === "ok" && preview.key === previewKey ? preview : null;
  const useTds = readyPreview?.tdsAvailable && (readyPreview.tdsInTemplate || directTds);
  const validTds =
    !useTds ||
    Object.entries(tds).every(
      ([key, v]) =>
        v.trim() !== "" &&
        Number.isFinite(Number(v)) &&
        Number(v) >= 0 &&
        Number(v) <= (key === "rate" || key === "cess" ? 100 : 1e12),
    );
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
    if (!showPreview || !canPreview) {
      requestId.current += 1;
      setPreview({ status: "idle" });
      return;
    }
    const id = ++requestId.current;
    setPreview({ status: "loading" });
    const timer = window.setTimeout(() => {
      void api<{
        success: true;
        data: {
          currency: string;
          lines: CompensationLine[];
          replacement?: { id: string } | null;
          previousTdsEnrollment?: boolean;
          previousTds?: Record<"rate" | "cess" | "previousSalary" | "previousTax", number>;
          tdsAvailable?: boolean;
          tdsInTemplate?: boolean;
          optionalComponents?: OptionalChoice[];
        };
      }>("/api/org/payroll/compensations/preview", {
        method: "POST",
        body: JSON.stringify({
          membershipId,
          templateId,
          annualCtc,
          effectiveFrom,
          optionalComponentIds: optionalIds,
        }),
      })
        .then((res) => {
          if (id !== requestId.current) return;
          const declarationKey = membershipId + ":" + effectiveFrom;
          if (initializedTds.current !== declarationKey) {
            initializedTds.current = declarationKey;
            setDirectTds(Boolean(res.data.previousTdsEnrollment));
            const previous = res.data.previousTds;
            setTds({
              rate: previous ? String(previous.rate) : "",
              cess: String(previous?.cess ?? 4),
              previousSalary: String(previous?.previousSalary ?? 0),
              previousTax: String(previous?.previousTax ?? 0),
            });
          }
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
  }, [
    showPreview,
    canPreview,
    membershipId,
    templateId,
    annualCtc,
    effectiveFrom,
    previewKey,
    previewAttempt,
  ]);

  const pickEmployee = (value: string) => {
    setDirectTds(false);
    setTds(emptyTds);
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
      }>("/api/org/payroll/compensations", {
        method: "POST",
        body: JSON.stringify({
          membershipId,
          templateId,
          annualCtc,
          effectiveFrom,
          changeReason: reason.trim() || null,
          confirm: true,
          salaryTds: useTds
            ? Object.fromEntries(Object.entries(tds).map(([k, v]) => [k, Number(v)]))
            : undefined,
          optionalComponentIds: optionalIds,
          replaceVersionId: replacement?.id,
          reassignVersionId: reassignment?.id,
        }),
      });
      const saved = replacement
        ? `CTC corrected from ${formatDisplayDate(effectiveFrom)}.`
        : res.data.status === "historical"
          ? `Backdated CTC saved for ${employee?.name ?? "the employee"} from ${formatDisplayDate(effectiveFrom)}. Later CTC versions remain unchanged.`
          : res.data.status === "scheduled"
            ? `CTC scheduled for ${employee?.name ?? "the employee"} from ${formatDisplayDate(effectiveFrom)}.`
            : `CTC saved for ${employee?.name ?? "the employee"}.`;
      showSuccess(res.warning ? `${saved} ${res.warning.message}` : saved);
      await onAssigned();
      onClose();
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

  const totals = readyPreview ? breakupTotals(readyPreview.lines) : null;
  const money = (value: number) => formatAmount(value, readyPreview?.currency ?? currency);
  const change = currentKnown && annualCtc > 0 ? annualCtc - currentCtc : null;
  const words = annualCtc > 0 ? amountInWords(annualCtc, currency) : "";
  const nextMonth = firstOfNextMonthIso();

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
              Preview the salary breakup before you save.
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
                    {current ? " Existing CTC versions remain in the salary timeline." : ""}
                  </p>
                </div>
              </div>
              <div className="sal-amount-row">
                <input
                  type="date"
                  className="salary-form-input sal-date"
                  value={effectiveFrom}
                  readOnly={Boolean(reassignment)}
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
              {replacement ? (
                <p className="sal-field-note">
                  A CTC version starts on this date. Confirm the replacement after reviewing the
                  breakup.
                </p>
              ) : effectiveFrom > today ? (
                <p className="sal-field-note">
                  Scheduled: it starts on {formatDisplayDate(effectiveFrom)}.
                </p>
              ) : current && effectiveFrom < current.effectiveFrom ? (
                <p className="sal-field-note">
                  This backdated CTC fills salary history until the next existing version. Later CTC
                  versions stay in place.
                </p>
              ) : null}
            </section>

            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">5</span>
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

              {!showPreview || preview.status === "idle" ? (
                <>
                  <ol className="sal-todo">
                    <li className={membershipId ? "is-done" : ""}>Select the employee</li>
                    <li className={templateId ? "is-done" : ""}>Choose a salary template</li>
                    <li className={annualCtc > 0 ? "is-done" : ""}>Enter the annual CTC</li>
                  </ol>
                  <button
                    type="button"
                    className="sal-preview-btn"
                    disabled={!canPreview}
                    onClick={() => setShowPreview(true)}
                  >
                    <Eye size={15} aria-hidden /> Preview breakup
                  </button>
                  {!canPreview ? (
                    <p className="sal-field-note">Complete the steps above to preview.</p>
                  ) : null}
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
                    <span>Breakup adds up to {formatAmount(annualCtc, currency)}.</span>
                  </div>
                  {preview.tdsAvailable && (
                    <fieldset className="sal-breakup-group">
                      <legend>Indian salary TDS</legend>
                      <label className="check">
                        <input
                          type="checkbox"
                          checked={Boolean(useTds)}
                          disabled={preview.tdsInTemplate}
                          onChange={(e) => setDirectTds(e.target.checked)}
                        />{" "}
                        {preview.tdsInTemplate
                          ? "Included by salary template"
                          : "Deduct TDS for this employee"}
                      </label>
                      {useTds && (
                        <>
                          <p className="sal-field-note">
                            Enter the reviewed average rate on projected taxable payroll earnings
                            for the April–March year containing the effective date. Account for the
                            employee’s regime, deductions, rebate and surcharge in this rate.
                            Payroll adds cess separately.
                          </p>
                          {(
                            [
                              ["rate", "Effective income tax rate before cess (%)"],
                              ["cess", "Health and education cess on tax (%)"],
                              [
                                "previousSalary",
                                "Previous employers’ taxable salary this tax year (₹)",
                              ],
                              ["previousTax", "Previous employers’ TDS this tax year (₹)"],
                            ] as const
                          ).map(([key, label]) => (
                            <label key={key}>
                              {label}
                              <input
                                type="number"
                                min="0"
                                step="any"
                                max={key === "rate" || key === "cess" ? 100 : 1e12}
                                required
                                value={tds[key]}
                                onChange={(e) => setTds({ ...tds, [key]: e.target.value })}
                              />
                            </label>
                          ))}
                        </>
                      )}
                    </fieldset>
                  )}
                  {preview.optionalComponents?.length ? (
                    <fieldset className="sal-breakup-group">
                      <h4>Optional components</h4>
                      <p className="sal-field-note">
                        Tick the ones this employee gets. The balance line absorbs the difference.
                      </p>
                      {preview.optionalComponents.map((choice) => (
                        <label key={choice.componentId} className="check">
                          <input
                            type="checkbox"
                            checked={choice.chosen}
                            disabled={choice.locked}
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
                      <div className="is-net">
                        <span>
                          Est. take-home <ArrowRight size={13} aria-hidden />
                        </span>
                        <strong>{money(totals.monthly.takeHome)}</strong>
                      </div>
                      <p className="sal-field-note">Per month, before income tax.</p>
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
              <span>Preview the breakup to enable saving.</span>
            ) : null}
          </div>
          <div className="salary-modal-actions">
            <button type="button" className="salary-modal-cancel-btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="salary-modal-save-btn"
              disabled={busy || !readyPreview || !validTds}
              onClick={() => {
                if (replacement) setConfirmReplacement(true);
                else void submit();
              }}
            >
              {busy
                ? "Saving…"
                : replacement
                  ? "Replace CTC for this date"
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
        open={confirmReplacement && Boolean(replacement)}
        title="Replace CTC for this date?"
        description={`This correction applies from ${formatDisplayDate(effectiveFrom)} and will be recorded in the audit log. Any difference for a published month is handled through payroll arrears.`}
        confirmLabel="Replace CTC"
        busy={busy}
        onClose={() => setConfirmReplacement(false)}
        onConfirm={submit}
      />
    </div>
  );
}
