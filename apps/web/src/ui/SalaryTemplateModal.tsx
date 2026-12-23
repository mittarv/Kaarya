import { useId, useMemo, useState } from "react";
import { AlertTriangle, Ban, CheckCircle2, Info, Sparkles, Trash2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { currencySelectOptions } from "../lib/country-options";
import Select from "./Select";
import {
  amountInWords,
  breakupTotals,
  COMPONENT_TYPE_INFO,
  COMPONENT_TYPE_ORDER,
  currencySymbol,
  describeRule,
  formatAmount,
  formatPayout,
  formatPlainNumber,
  linesToPreviewInputs,
  mapTemplateLinesToForm,
  METHOD_INFO,
  METHOD_ORDER,
  PAY_FREQUENCY_INFO,
  sampleCtcSuggestions,
  type PayFrequency,
  type CalcMethod,
  type ComponentType,
  type FormTemplateLine,
  type SalaryComponent,
  type SalaryTemplate,
} from "../lib/salary-structure";

const isRemainingMethod = (method: CalcMethod) =>
  method === "remaining_of_ctc" || method === "remaining_of_gross";
import {
  DEFAULT_SAMPLE_CTC,
  fixedTemplateCtc,
  previewCompensation,
  representativeVariableCtc,
  type PreviewLineInput,
  type PreviewResult,
} from "../lib/salary-structure-preview";
import { useCountryCatalog } from "../lib/useCountryCatalog";

/** Yearly CTC used for the preview when the user has not typed one. */
export const EXAMPLE_CTC = Number(DEFAULT_SAMPLE_CTC);

/** The typed sample if it is a usable number, otherwise the example CTC. */
export const effectiveSampleCtc = (value: string) => {
  const n = Number(value);
  return value.trim() !== "" && Number.isFinite(n) && n > 0 ? n : EXAMPLE_CTC;
};

const typedSampleCtc = (value: string) => {
  const n = Number(value);
  return value.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null;
};

/**
 * Preview CTC for a template: the total of its components when that total does
 * not depend on CTC, otherwise the typed sample. The example CTC is only used
 * when a caller still asks for it.
 */
export const useCtcPreview = (
  sampleCtc: string,
  inputs: PreviewLineInput[],
  options?: { example?: boolean },
) =>
  useMemo(() => {
    const fixedCtc = fixedTemplateCtc(inputs);
    const typed = typedSampleCtc(sampleCtc);
    const allowExample = options?.example !== false;
    if (fixedCtc !== null) {
      return {
        fixedCtc,
        ctc: fixedCtc,
        scalesWithEmployee: false,
        preview: previewCompensation(fixedCtc, inputs),
      };
    }
    if (typed !== null) {
      return {
        fixedCtc: null,
        ctc: typed,
        scalesWithEmployee: false,
        preview: previewCompensation(typed, inputs),
      };
    }
    if (allowExample) {
      return {
        fixedCtc: null,
        ctc: EXAMPLE_CTC,
        scalesWithEmployee: false,
        preview: previewCompensation(EXAMPLE_CTC, inputs),
      };
    }
    const ctc = representativeVariableCtc(inputs);
    const preview = !inputs.length
      ? { ok: false as const, code: "empty", message: "Add at least one component." }
      : ctc === null
        ? previewCompensation(
            Math.max(
              1,
              inputs.reduce((sum, line) => sum + (line.amount ?? 0), 0),
            ),
            inputs,
          )
        : previewCompensation(ctc, inputs);
    return {
      fixedCtc: null,
      ctc: preview.ok ? (ctc ?? 0) : 0,
      scalesWithEmployee: true,
      preview,
    };
  }, [sampleCtc, inputs, options?.example]);

export function SampleCtcCheck({
  currency,
  sampleCtc,
  onSampleCtcChange,
  preview,
  fixedCtc = null,
  onFillRemaining,
  showLines = false,
  showSampleInput = true,
  scalesWithEmployee = false,
  loading = false,
}: {
  currency: string;
  sampleCtc: string;
  onSampleCtcChange: (value: string) => void;
  preview: PreviewResult;
  fixedCtc?: number | null;
  onFillRemaining?: () => void;
  showLines?: boolean;
  showSampleInput?: boolean;
  /** The template has no single annual total; amounts follow the employee's CTC. */
  scalesWithEmployee?: boolean;
  loading?: boolean;
}) {
  const inputId = useId();
  const sample = fixedCtc ?? effectiveSampleCtc(sampleCtc);
  const usingExample = sample === EXAMPLE_CTC && Number(sampleCtc) !== EXAMPLE_CTC;
  const totals = preview.ok ? breakupTotals(preview.lines) : null;
  const words = amountInWords(sample, currency);
  const money = (value: number) => formatAmount(value, currency);

  return (
    <div className="sal-check">
      <div className="sal-check-head">
        <h3>Preview</h3>
        {loading ? null : fixedCtc !== null ? (
          <span className="sal-mode is-fixed">Based on selected components</span>
        ) : scalesWithEmployee ? (
          <span className="sal-mode">Set when you assign CTC</span>
        ) : preview.ok ? (
          <span className="sal-mode">Updates as you edit</span>
        ) : null}
      </div>

      {fixedCtc !== null && !loading ? (
        <div className="sal-fixed-ctc">
          <span className="sal-label">Annual total from selected components</span>
          <strong>{formatAmount(fixedCtc, currency)}</strong>
          <p>This total comes from the components in this template. It is not a sample salary.</p>
        </div>
      ) : scalesWithEmployee && !loading ? (
        <p className="sal-field-note">
          This breakup is calculated from each employee&apos;s annual CTC when you assign the
          template. There is no sample salary in this preview.
        </p>
      ) : showSampleInput ? (
        <>
          <label className="sal-check-input" htmlFor={inputId}>
            <span className="sal-label">Annual salary budget to preview</span>
            <span className="sal-money-field">
              <span className="sal-money-prefix">{currencySymbol(currency)}</span>
              <input
                id={inputId}
                type="number"
                inputMode="decimal"
                min={1}
                step="1"
                value={sampleCtc}
                onChange={(e) => onSampleCtcChange(e.target.value)}
                placeholder={formatPlainNumber(EXAMPLE_CTC, currency)}
                disabled={loading}
              />
            </span>
          </label>
          <p className="sal-field-note">
            {usingExample
              ? `Showing an example based on ${words} a year. This amount is only for preview and is not saved.`
              : `${words} a year`}
          </p>

          <div className="sal-chip-row" aria-label="Quick amounts">
            {sampleCtcSuggestions(currency).map((value) => (
              <button
                key={value}
                type="button"
                className={`sal-chip${!usingExample && sample === value ? " is-selected" : ""}`}
                onClick={() => onSampleCtcChange(String(value))}
                disabled={loading}
              >
                {formatAmount(value, currency)}
              </button>
            ))}
          </div>
        </>
      ) : null}

      {loading ? (
        <p className="sal-check-empty">Loading template…</p>
      ) : !preview.ok && preview.code === "empty" ? (
        <p className="sal-check-empty">Add components on the left to see the monthly breakup.</p>
      ) : !preview.ok ? (
        <div className="sal-status is-error" role="status">
          <AlertTriangle size={16} aria-hidden />
          <span>{preview.message}</span>
        </div>
      ) : (
        <>
          {preview.status === "balanced" ? (
            <div className="sal-status is-ok" role="status">
              <CheckCircle2 size={16} aria-hidden />
              <span>
                {scalesWithEmployee ? (
                  "This template fills each employee's CTC when you assign it."
                ) : fixedCtc !== null ? (
                  "These components add up to the annual total above."
                ) : (
                  <>
                    For an annual salary budget of <strong>{formatAmount(sample, currency)}</strong>
                    , your selected components add up to the full amount.
                  </>
                )}
              </span>
            </div>
          ) : scalesWithEmployee ? (
            <div className="sal-status is-warn" role="status">
              <Info size={16} aria-hidden />
              <span>
                These components do not add up to the employee&apos;s CTC. Add a balance component
                before activating. You can still save the draft.
              </span>
            </div>
          ) : preview.status === "under" ? (
            <div className="sal-status is-warn" role="status">
              <Info size={16} aria-hidden />
              <span>
                For an annual salary budget of <strong>{formatAmount(sample, currency)}</strong>,
                your selected components add up to{" "}
                <strong>{formatAmount(preview.allocationTotal, currency)}</strong>.{" "}
                <strong>{formatAmount(preview.gap, currency)}</strong> (
                {formatPlainNumber(Math.round((100 - preview.allocatedPct) * 10) / 10, currency)}
                %) is still unassigned.
              </span>
            </div>
          ) : (
            <div className="sal-status is-error" role="status">
              <AlertTriangle size={16} aria-hidden />
              <span>
                For an annual salary budget of <strong>{formatAmount(sample, currency)}</strong>,
                your selected components total{" "}
                <strong>{formatAmount(preview.allocationTotal, currency)}</strong>. That is{" "}
                <strong>{formatAmount(Math.abs(preview.gap), currency)}</strong> over budget. Reduce
                one or more component amounts or percentages.
              </span>
            </div>
          )}

          {preview.status === "under" && onFillRemaining ? (
            <button type="button" className="sal-suggest-btn" onClick={onFillRemaining}>
              <Sparkles size={15} aria-hidden /> Put the rest in an allowance automatically
            </button>
          ) : null}

          {scalesWithEmployee ? null : totals ? (
            <>
              <p className="sal-summary-note">
                Annual total includes employee earnings and employer contributions. Take-home is
                shown before income tax.
              </p>
              <table className="sal-summary">
                <thead>
                  <tr>
                    <th />
                    <th>Per month</th>
                    <th>Per year</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <span className="sal-summary-label">
                        <span className="sal-dot is-earning" /> Earnings
                      </span>
                    </td>
                    <td>{money(totals.monthly.earnings)}</td>
                    <td>{formatAmount(totals.earnings, currency)}</td>
                  </tr>
                  {totals.employer > 0 ? (
                    <tr>
                      <td>
                        <span className="sal-summary-label">
                          <span className="sal-dot is-employer" /> Employer contributions
                        </span>
                      </td>
                      <td>{money(totals.monthly.employer)}</td>
                      <td>{formatAmount(totals.employer, currency)}</td>
                    </tr>
                  ) : null}
                  <tr className="is-total">
                    <td>Annual total</td>
                    <td>{money(totals.monthly.ctc)}</td>
                    <td>{formatAmount(totals.ctc, currency)}</td>
                  </tr>
                  {totals.deductions > 0 ? (
                    <tr>
                      <td>
                        <span className="sal-summary-label">
                          <span className="sal-dot is-deduction" /> Deductions
                        </span>
                      </td>
                      <td>− {money(totals.monthly.deductions)}</td>
                      <td>− {formatAmount(totals.deductions, currency)}</td>
                    </tr>
                  ) : null}
                  <tr className="is-takehome">
                    <td>Take-home (before tax)</td>
                    <td>{money(totals.monthly.takeHome)}</td>
                    <td>{formatAmount(totals.takeHome, currency)}</td>
                  </tr>
                </tbody>
              </table>
            </>
          ) : null}

          {!scalesWithEmployee && totals?.periodic.length ? (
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

          {showLines && preview.ok && !scalesWithEmployee ? (
            <ul className="sal-check-lines">
              {preview.lines.map((line) => (
                <li key={line.componentId}>
                  <span>
                    <span className={`sal-dot is-${dotClass(line.componentType)}`} />
                    {line.componentName}
                  </span>
                  <strong>{formatPayout(line.annualAmount, line.payFrequency, currency)}</strong>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}

const dotClass = (type: string) =>
  type === "employer_contribution" ? "employer" : type === "deduction" ? "deduction" : "earning";

type Props = {
  template: SalaryTemplate | null;
  components: SalaryComponent[];
  onClose: () => void;
  onSaved: () => Promise<void>;
};

export default function SalaryTemplateModal({ template, components, onClose, onSaved }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const countryList = useCountryCatalog();

  const [name, setName] = useState(template?.name ?? "");
  const [documentTitle, setDocumentTitle] = useState(template?.documentTitle ?? "");
  const [currency, setCurrency] = useState(template?.currency ?? "INR");
  const [sampleCtc, setSampleCtc] = useState("");
  const [savedId, setSavedId] = useState<string | null>(template?.id ?? null);
  const [status, setStatus] = useState(template?.status ?? "draft");
  const isActive = status === "active";
  const [lines, setLines] = useState<FormTemplateLine[]>(() =>
    mapTemplateLinesToForm(template?.lines),
  );
  const [busy, setBusy] = useState<"draft" | "activate" | "deactivate" | "save" | null>(null);
  const [triedSave, setTriedSave] = useState(false);

  const currencyOptions = useMemo(
    () => currencySelectOptions([...countryList.map((c) => c.currencyCode), currency]),
    [countryList, currency],
  );

  const catalogById = useMemo(() => new Map(components.map((c) => [c.id, c])), [components]);
  const activeComponents = useMemo(
    () => components.filter((c) => c.status === "active" && c.appliesIn !== "payroll"),
    [components],
  );

  const typeOf = (line: FormTemplateLine): ComponentType =>
    catalogById.get(line.componentId)?.componentType ?? line.componentType ?? "earning";
  const nameOf = (componentId: string) =>
    catalogById.get(componentId)?.name ??
    lines.find((l) => l.componentId === componentId)?.componentName;

  const previewInputs = useMemo(() => linesToPreviewInputs(lines, components), [lines, components]);
  const {
    fixedCtc,
    ctc: sample,
    preview,
    scalesWithEmployee,
  } = useCtcPreview(sampleCtc, previewInputs, { example: false });
  const annualById = useMemo(() => {
    const map = new Map<string, number>();
    if (preview.ok) for (const line of preview.lines) map.set(line.componentId, line.annualAmount);
    return map;
  }, [preview]);

  const usedIds = new Set(lines.map((l) => l.componentId));
  const visibleTypes = COMPONENT_TYPE_ORDER.filter(
    (type) =>
      activeComponents.some((c) => c.componentType === type) ||
      lines.some((l) => typeOf(l) === type),
  );
  const hasRemaining = lines.some((l) => isRemainingMethod(l.calculationMethod));
  const balanced = preview.ok && preview.status === "balanced";

  const blockers: string[] = [];
  if (!name.trim()) blockers.push("Give the template a name.");
  if (lines.length === 0) blockers.push("Add at least one component.");
  const canSave = blockers.length === 0;

  const updateLine = (index: number, patch: Partial<FormTemplateLine>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  const removeLine = (index: number) =>
    setLines((current) => {
      const removedId = current[index]?.componentId;
      const next: FormTemplateLine[] = [];
      current.forEach((line, i) => {
        if (i === index) return;
        next.push(
          removedId && line.referenceComponentId === removedId
            ? { ...line, referenceComponentId: "" }
            : line,
        );
      });
      return next;
    });

  const addComponent = (component: SalaryComponent) => {
    let method = component.calculationMethod;
    if (isRemainingMethod(method) && (hasRemaining || component.componentType !== "earning")) {
      method = "percent_of_ctc";
    }
    setLines((current) => [
      ...current,
      {
        componentId: component.id,
        calculationMethod: method,
        percent: component.defaultPercent ?? "",
        amount: component.defaultAmount ?? "",
        amountBasis: "year",
        formula: component.defaultFormula ?? "",
        referenceComponentId: "",
        componentName: component.name,
        componentType: component.componentType,
        componentStatus: component.status,
        code: component.code,
      },
    ]);
  };

  const fillRemaining = () => {
    const unusedEarnings = activeComponents.filter(
      (c) => c.componentType === "earning" && !usedIds.has(c.id),
    );
    const preferred =
      unusedEarnings.find((c) => /special|flexi|balance|other allow/i.test(c.name)) ??
      unusedEarnings[0];
    if (!preferred) {
      showError("Add an earning such as Special Allowance under Components first.");
      return;
    }
    setLines((current) => [
      ...current,
      {
        componentId: preferred.id,
        calculationMethod: "remaining_of_gross",
        percent: "",
        amount: "",
        formula: "",
        referenceComponentId: "",
        componentName: preferred.name,
        componentType: preferred.componentType,
        componentStatus: preferred.status,
      },
    ]);
  };

  const payload = () => {
    const ordered = COMPONENT_TYPE_ORDER.flatMap((type) => lines.filter((l) => typeOf(l) === type));
    return {
      name: name.trim(),
      documentTitle: documentTitle.trim() || null,
      description: template?.description ?? null,
      currency,
      lines: ordered.map((line, index) => ({
        componentId: line.componentId,
        calculationMethod: line.calculationMethod,
        percent:
          line.calculationMethod === "percent_of_ctc" ||
          line.calculationMethod === "percent_of_component"
            ? Number(line.percent)
            : null,
        amount:
          line.calculationMethod === "fixed"
            ? (() => {
                const n = Number(line.amount);
                if (!Number.isFinite(n)) return null;
                return line.amountBasis === "month" ? n * 12 : n;
              })()
            : null,
        formula: line.calculationMethod === "custom_formula" ? line.formula || null : null,
        referenceComponentId:
          line.calculationMethod === "percent_of_component" ? line.referenceComponentId : null,
        sortOrder: index,
      })),
    };
  };

  const save = async (intent: "draft" | "activate" | "save") => {
    setTriedSave(true);
    if (!canSave) return;
    if (intent === "activate" && (!balanced || sample <= 0)) return;
    setBusy(intent);
    try {
      let id = savedId;
      const validationCtc = sample > 0 ? sample : 100_000;
      const { lines: componentLines, ...templateDetails } = payload();
      const unchangedStructure =
        isActive &&
        template !== null &&
        template.currency === currency &&
        JSON.stringify(lines) === JSON.stringify(mapTemplateLinesToForm(template.lines));
      const body = {
        ...templateDetails,
        ...(unchangedStructure ? {} : { lines: componentLines }),
        ...(isActive || intent === "activate" ? { sampleCtc: validationCtc } : {}),
      };
      if (!id) {
        const res = await api<{ success: true; data: SalaryTemplate }>(
          "/api/org/payroll/salary-templates",
          { method: "POST", body: JSON.stringify(payload()) },
        );
        id = res.data.id;
        setSavedId(id);
      } else {
        await api(`/api/org/payroll/salary-templates/${id}`, {
          method: "PUT",
          body: JSON.stringify(body),
        });
      }
      if (intent === "activate" && id && !isActive) {
        await api(`/api/org/payroll/salary-templates/${id}/activate`, {
          method: "POST",
          body: JSON.stringify({ sampleCtc: validationCtc }),
        });
        setStatus("active");
        showSuccess("Template saved and activated. You can now assign it to employees.");
      } else if (isActive) {
        showSuccess("Template updated.");
      } else {
        showSuccess("Template saved. Activate it when it is ready to assign.");
      }
      await onSaved();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save template.");
    } finally {
      setBusy(null);
    }
  };

  const deactivate = async () => {
    if (!savedId || busy) return;
    setBusy("deactivate");
    try {
      await api(`/api/org/payroll/salary-templates/${savedId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: "inactive" }),
      });
      setStatus("inactive");
      showSuccess("Template deactivated. Existing employee CTC records are kept.");
      await onSaved();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not deactivate template.");
    } finally {
      setBusy(null);
    }
  };

  const activateHint = !preview.ok
    ? preview.code === "empty"
      ? "Add at least one component before activating."
      : "Fix the preview before activating."
    : !balanced
      ? scalesWithEmployee
        ? "These components do not add up to the employee's CTC, so it cannot be activated yet."
        : "Components must add up to the annual total before activating."
      : "";

  return (
    <div className="salary-modal-overlay" role="presentation">
      <div
        className="salary-modal-dialog sal-builder"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sal-builder-title"
      >
        <div className="salary-modal-header">
          <div>
            <h2 id="sal-builder-title">
              {template ? `Edit ${template.name}` : "Create a salary template"}
            </h2>
            <p className="salary-modal-subtitle">
              Choose the parts of pay and how they are calculated. CTC means the employer&apos;s
              total yearly cost. Enter each employee&apos;s annual salary when you assign this
              template.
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
                  <h3>Name the template</h3>
                  <p>Use a name people will recognise when assigning CTC.</p>
                </div>
              </div>
              <div className="sal-basics-grid">
                <label className="sal-field sal-field-wide">
                  <span className="sal-label">Payroll document title</span>
                  <input
                    className="salary-form-input"
                    value={documentTitle}
                    onChange={(event) => setDocumentTitle(event.target.value)}
                    maxLength={80}
                    placeholder="e.g. Payslip or Payment Advice"
                  />
                </label>
                <label className="sal-field">
                  <span className="sal-label">
                    Template name <span className="salary-required-star">*</span>
                  </span>
                  <input
                    className="salary-form-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Standard structure"
                    aria-invalid={triedSave && !name.trim()}
                  />
                </label>
                <label className="sal-field">
                  <span className="sal-label">Currency</span>
                  <Select
                    className="sal-currency-select"
                    value={currency}
                    onChange={(value) => setCurrency(value.toUpperCase())}
                    options={currencyOptions.map((option) => ({
                      value: option.value,
                      label: `${option.label} (${option.value})`,
                    }))}
                    searchable
                    aria-label="Currency"
                  />
                </label>
              </div>
            </section>

            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">2</span>
                <div>
                  <h3>Add components</h3>
                  <p>
                    Earnings and employer contributions together make up the CTC. Deductions are
                    taken out of the employee&apos;s pay.
                  </p>
                </div>
              </div>

              {visibleTypes.length === 0 ? (
                <p className="sal-group-empty">
                  No active components yet. Create Basic, HRA and the rest under Components first.
                </p>
              ) : null}

              {visibleTypes.map((type) => {
                const info = COMPONENT_TYPE_INFO[type];
                const entries = lines
                  .map((line, index) => ({ line, index }))
                  .filter(({ line }) => typeOf(line) === type);
                const available = activeComponents.filter(
                  (c) => c.componentType === type && !usedIds.has(c.id),
                );
                return (
                  <div key={type} className={`sal-group is-${dotClass(type)}`}>
                    <div className="sal-group-head">
                      <h4>
                        <span className={`sal-dot is-${dotClass(type)}`} />
                        {info.plural}
                      </h4>
                      <p>{info.hint}</p>
                    </div>

                    {entries.length ? (
                      <ul className="sal-lines">
                        {entries.map(({ line, index }) => (
                          <TemplateLineRow
                            key={`${line.componentId}-${index}`}
                            line={line}
                            index={index}
                            type={type}
                            currency={currency}
                            lines={lines}
                            activeComponents={activeComponents}
                            usedIds={usedIds}
                            hasRemaining={hasRemaining}
                            nameOf={nameOf}
                            annual={annualById.get(line.componentId)}
                            frequency={
                              catalogById.get(line.componentId)?.payFrequency ??
                              line.payFrequency ??
                              "monthly"
                            }
                            onChange={(patch) => updateLine(index, patch)}
                            onRemove={() => removeLine(index)}
                          />
                        ))}
                      </ul>
                    ) : null}

                    {available.length ? (
                      <label className="sal-add-field">
                        <span className="sal-label">
                          {entries.length ? "Add another" : "Add"} {info.label.toLowerCase()}
                        </span>
                        <Select
                          aria-label={info.label}
                          className="salary-shared-select"
                          value=""
                          onChange={(nextValue) => {
                            const picked = catalogById.get(nextValue);
                            if (picked) addComponent(picked);
                          }}
                          placeholder={`Select ${info.label.toLowerCase()}`}
                          options={available.map((c) => ({ value: c.id, label: c.name }))}
                        />
                      </label>
                    ) : entries.length === 0 ? null : (
                      <p className="sal-group-empty">
                        All active {info.plural.toLowerCase()} are added.
                      </p>
                    )}
                  </div>
                );
              })}
            </section>
          </div>

          <aside className="sal-builder-side">
            <SampleCtcCheck
              currency={currency}
              sampleCtc={sampleCtc}
              onSampleCtcChange={setSampleCtc}
              preview={preview}
              fixedCtc={fixedCtc}
              onFillRemaining={hasRemaining ? undefined : fillRemaining}
              showSampleInput={false}
              scalesWithEmployee={scalesWithEmployee}
            />
          </aside>
        </div>

        <div className="sal-builder-foot">
          <div className="sal-foot-hints" aria-live="polite">
            {triedSave && blockers.length ? (
              <span className="sal-foot-error">{blockers[0]}</span>
            ) : !isActive && activateHint && canSave ? (
              <span>{activateHint} Saving does not change its status.</span>
            ) : !isActive && balanced && canSave ? (
              <span>Save keeps the current status. Activate makes it ready to assign.</span>
            ) : null}
          </div>
          <div className="salary-modal-actions">
            {template && isActive ? (
              <button
                type="button"
                className="salary-action-deactivate is-deactivate"
                disabled={busy !== null}
                onClick={() => void deactivate()}
              >
                <Ban size={14} aria-hidden />
                {busy === "deactivate" ? "Deactivating…" : "Deactivate"}
              </button>
            ) : null}
            <button type="button" className="salary-modal-cancel-btn" onClick={onClose}>
              Cancel
            </button>
            {isActive ? (
              <button
                type="button"
                className="salary-modal-save-btn"
                disabled={busy !== null}
                onClick={() => void save("save")}
              >
                {busy === "save" ? "Saving…" : "Save changes"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="sal-btn-secondary"
                  disabled={busy !== null}
                  onClick={() => void save("draft")}
                >
                  {busy === "draft" ? "Saving…" : template ? "Save" : "Save as draft"}
                </button>
                <button
                  type="button"
                  className="salary-modal-save-btn"
                  disabled={busy !== null || !balanced || !canSave}
                  title={activateHint || undefined}
                  onClick={() => void save("activate")}
                >
                  {busy === "activate" ? "Activating…" : template ? "Activate" : "Save & activate"}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TemplateLineRow({
  line,
  index,
  type,
  currency,
  lines,
  activeComponents,
  usedIds,
  hasRemaining,
  nameOf,
  annual,
  frequency,
  onChange,
  onRemove,
}: {
  line: FormTemplateLine;
  index: number;
  type: ComponentType;
  currency: string;
  lines: FormTemplateLine[];
  activeComponents: SalaryComponent[];
  usedIds: Set<string>;
  hasRemaining: boolean;
  nameOf: (componentId: string) => string | undefined;
  annual: number | undefined;
  frequency: PayFrequency;
  onChange: (patch: Partial<FormTemplateLine>) => void;
  onRemove: () => void;
}) {
  const componentChoices = activeComponents.filter(
    (c) => c.componentType === type && (c.id === line.componentId || !usedIds.has(c.id)),
  );
  const isTds = componentChoices.some((c) => c.id === line.componentId && c.isSalaryTds);
  const currentMissing = !componentChoices.some((c) => c.id === line.componentId);
  const baseChoices = lines.filter(
    (l) =>
      l.componentId &&
      l.componentId !== line.componentId &&
      !isRemainingMethod(l.calculationMethod),
  );
  const label = nameOf(line.componentId) ?? "Component";

  const methodAllowed = (method: CalcMethod) => {
    if (!isRemainingMethod(method)) return true;
    if (type !== "earning") return false;
    return !hasRemaining || isRemainingMethod(line.calculationMethod);
  };

  return (
    <li className="sal-line">
      <div className="sal-line-fields">
        <Select
          className="salary-shared-select sal-line-component"
          value={line.componentId}
          aria-label={`Component ${index + 1}`}
          onChange={(nextValue) => {
            const picked = activeComponents.find((c) => c.id === nextValue);
            onChange({
              componentId: nextValue,
              componentName: picked?.name,
              componentType: picked?.componentType,
              componentStatus: picked?.status,
              ...(picked?.isSalaryTds
                ? {
                    calculationMethod: "fixed",
                    amount: "0",
                    formula: "",
                    referenceComponentId: "",
                    percent: "",
                  }
                : {}),
            });
          }}
          options={[
            ...(currentMissing
              ? [
                  {
                    value: line.componentId,
                    label: `${line.componentName ?? "Inactive component"} (inactive)`,
                  },
                ]
              : []),
            ...componentChoices.map((c) => ({ value: c.id, label: c.name })),
          ]}
        />

        {isTds ? (
          <span className="sal-field-note">
            Calculated on each payslip from the employee’s TDS declaration.
          </span>
        ) : (
          <Select
            className="salary-shared-select sal-line-method"
            value={line.calculationMethod}
            aria-label={`How ${label} is calculated`}
            onChange={(nextValue) => onChange({ calculationMethod: nextValue as CalcMethod })}
            options={METHOD_ORDER.map((method) => ({
              value: method,
              label: METHOD_INFO[method].label,
              disabled: !methodAllowed(method),
            }))}
          />
        )}

        {line.calculationMethod === "percent_of_ctc" ||
        line.calculationMethod === "percent_of_component" ? (
          <label className="sal-unit-input">
            <input
              type="number"
              min={0}
              max={100}
              step="0.01"
              inputMode="decimal"
              value={line.percent}
              placeholder="e.g. 40"
              aria-label={`${label} percentage`}
              onChange={(e) => onChange({ percent: e.target.value })}
            />
            <span>%</span>
          </label>
        ) : null}

        {line.calculationMethod === "percent_of_component" ? (
          <Select
            className="salary-shared-select sal-line-base"
            value={line.referenceComponentId}
            aria-label={`${label} is a percentage of`}
            onChange={(nextValue) => onChange({ referenceComponentId: nextValue })}
            options={[
              { value: "", label: "of which component?" },
              ...baseChoices.map((l) => ({
                value: l.componentId,
                label: `of ${nameOf(l.componentId)}`,
              })),
            ]}
          />
        ) : null}

        {!isTds && line.calculationMethod === "fixed" ? (
          <div className="sal-fixed-amount">
            <label className="sal-unit-input is-money">
              <span>{currencySymbol(currency)}</span>
              <input
                type="number"
                min={0}
                step="1"
                inputMode="decimal"
                value={line.amount}
                placeholder={line.amountBasis === "month" ? "e.g. 17000" : "e.g. 204000"}
                aria-label={`${label} amount`}
                onChange={(e) => onChange({ amount: e.target.value })}
              />
            </label>
            <Select
              className="salary-shared-select sal-line-basis"
              value={line.amountBasis ?? "year"}
              aria-label={`${label} amount period`}
              onChange={(nextValue) => {
                const next = nextValue as "year" | "month";
                const prev = line.amountBasis ?? "year";
                const n = Number(line.amount);
                if (Number.isFinite(n) && n > 0 && next !== prev) {
                  // Keep the same money when switching period.
                  onChange({
                    amountBasis: next,
                    amount: String(next === "month" ? Math.round((n / 12) * 100) / 100 : n * 12),
                  });
                } else {
                  onChange({ amountBasis: next });
                }
              }}
              options={[
                { value: "year", label: "per year" },
                { value: "month", label: "per month" },
              ]}
            />
          </div>
        ) : null}

        {line.calculationMethod === "custom_formula" ? (
          <div className="sal-formula-field">
            <input
              type="text"
              className="salary-form-input"
              placeholder="e.g. min(BASIC * 0.12, 36000)"
              value={line.formula ?? ""}
              aria-label={`${label} formula`}
              onChange={(e) => onChange({ formula: e.target.value })}
            />
          </div>
        ) : null}
      </div>

      <div className="sal-line-result">
        <strong>
          {annual !== undefined
            ? formatAmount(annual / PAY_FREQUENCY_INFO[frequency].perYear, currency)
            : "—"}
        </strong>
      </div>

      <button
        type="button"
        className="salary-line-trash-btn sal-line-remove"
        aria-label={`Remove ${label}`}
        title="Remove"
        onClick={onRemove}
      >
        <Trash2 size={16} />
      </button>

      <p className="sal-line-rule">
        <strong>{label}</strong> = {describeRule(line, currency, nameOf)}
        {line.calculationMethod === "remaining_of_gross"
          ? " · fills gross after other earnings"
          : line.calculationMethod === "remaining_of_ctc"
            ? " · balances the total"
            : ""}
        {/\b((monthly|annual)\s+)?gross\b/i.test(label) &&
        lines.some(
          (other) =>
            other.componentId &&
            other.componentId !== line.componentId &&
            other.calculationMethod === "percent_of_component" &&
            other.referenceComponentId === line.componentId,
        )
          ? " · breakdown base (not added again to CTC)"
          : ""}
      </p>
    </li>
  );
}
