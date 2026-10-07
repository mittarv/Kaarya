import { useId, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Plus, Sparkles, Trash2, X } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { currencySelectOptions } from "../lib/country-options";
import {
  amountInWords,
  breakupTotals,
  compactAmount,
  COMPONENT_TYPE_INFO,
  COMPONENT_TYPE_ORDER,
  currencySymbol,
  describeRule,
  formatAmount,
  formatMonthly,
  formatPlainNumber,
  linesToPreviewInputs,
  mapTemplateLinesToForm,
  METHOD_INFO,
  METHOD_ORDER,
  sampleCtcSuggestions,
  type CalcMethod,
  type ComponentType,
  type FormTemplateLine,
  type SalaryComponent,
  type SalaryTemplate,
} from "../lib/salary-structure";
import {
  DEFAULT_SAMPLE_CTC,
  previewCompensation,
  type PreviewResult,
} from "../lib/salary-structure-preview";
import { useCountryCatalog } from "../lib/useCountryCatalog";

/** Checks structure (references, percentages) when no sample CTC has been typed yet. */
const STRUCTURE_CHECK_CTC = 1_000_000;

export function SampleCtcCheck({
  currency,
  sampleCtc,
  onSampleCtcChange,
  preview,
  onFillRemaining,
  showLines = false,
  loading = false,
}: {
  currency: string;
  sampleCtc: string;
  onSampleCtcChange: (value: string) => void;
  preview: PreviewResult;
  onFillRemaining?: () => void;
  showLines?: boolean;
  loading?: boolean;
}) {
  const inputId = useId();
  const sample = Number(sampleCtc);
  const sampleValid = sampleCtc.trim() !== "" && Number.isFinite(sample) && sample > 0;
  const totals = preview.ok ? breakupTotals(preview.lines) : null;
  const words = sampleValid ? amountInWords(sample, currency) : "";

  return (
    <div className="sal-check">
      <div className="sal-check-head">
        <h3>Check with a sample CTC</h3>
        <p>Only used to see how the template splits pay. It is not saved and is not a limit.</p>
      </div>

      <label className="sal-money-field" htmlFor={inputId}>
        <span className="sal-money-prefix">{currencySymbol(currency)}</span>
        <input
          id={inputId}
          type="number"
          inputMode="decimal"
          min={1}
          step="1"
          value={sampleCtc}
          onChange={(e) => onSampleCtcChange(e.target.value)}
          placeholder={`e.g. ${formatPlainNumber(Number(DEFAULT_SAMPLE_CTC), currency)}`}
          disabled={loading}
          aria-label="Sample annual CTC"
        />
        <span className="sal-money-suffix">per year</span>
      </label>
      {words ? <p className="sal-field-note">{words} a year</p> : null}

      <div className="sal-chip-row" aria-label="Sample CTC suggestions">
        {sampleCtcSuggestions(currency).map((value) => (
          <button
            key={value}
            type="button"
            className={`sal-chip${sample === value ? " is-selected" : ""}`}
            onClick={() => onSampleCtcChange(String(value))}
            disabled={loading}
          >
            {compactAmount(value, currency)}
          </button>
        ))}
      </div>

      {loading ? (
        <p className="sal-check-empty">Loading template…</p>
      ) : !sampleValid ? (
        <p className="sal-check-empty">
          Type an amount or pick one above to see the monthly breakup.
        </p>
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
              <span>Adds up to the full CTC. Ready to activate.</span>
            </div>
          ) : preview.status === "under" ? (
            <div className="sal-status is-warn" role="status">
              <Info size={16} aria-hidden />
              <span>
                {formatAmount(preview.gap, currency)} (
                {formatPlainNumber(100 - preview.allocatedPct, currency)}
                %) of the CTC is not assigned to any item yet.
              </span>
            </div>
          ) : (
            <div className="sal-status is-error" role="status">
              <AlertTriangle size={16} aria-hidden />
              <span>
                Items add up to {formatAmount(Math.abs(preview.gap), currency)} more than the CTC.
                Lower a percentage or amount.
              </span>
            </div>
          )}

          {preview.status === "under" && onFillRemaining ? (
            <button type="button" className="sal-suggest-btn" onClick={onFillRemaining}>
              <Sparkles size={15} aria-hidden /> Put the rest in an allowance automatically
            </button>
          ) : null}

          <div className="sal-meter" aria-hidden>
            <span
              className="sal-meter-earning"
              style={{ width: `${Math.min(100, (preview.earningsTotal / sample) * 100)}%` }}
            />
            <span
              className="sal-meter-employer"
              style={{
                width: `${Math.max(0, Math.min(100 - (preview.earningsTotal / sample) * 100, (preview.employerTotal / sample) * 100))}%`,
              }}
            />
          </div>

          {totals ? (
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
                    <span className="sal-dot is-earning" /> Earnings (gross pay)
                  </td>
                  <td>{formatMonthly(totals.earnings, currency)}</td>
                  <td>{formatAmount(totals.earnings, currency, { whole: true })}</td>
                </tr>
                {totals.employer > 0 ? (
                  <tr>
                    <td>
                      <span className="sal-dot is-employer" /> Employer contributions
                    </td>
                    <td>{formatMonthly(totals.employer, currency)}</td>
                    <td>{formatAmount(totals.employer, currency, { whole: true })}</td>
                  </tr>
                ) : null}
                <tr className="is-total">
                  <td>Total cost to company</td>
                  <td>{formatMonthly(totals.ctc, currency)}</td>
                  <td>{formatAmount(totals.ctc, currency, { whole: true })}</td>
                </tr>
                {totals.deductions > 0 ? (
                  <tr>
                    <td>
                      <span className="sal-dot is-deduction" /> Deductions
                    </td>
                    <td>− {formatMonthly(totals.deductions, currency)}</td>
                    <td>− {formatAmount(totals.deductions, currency, { whole: true })}</td>
                  </tr>
                ) : null}
                <tr className="is-takehome">
                  <td>Estimated take-home</td>
                  <td>{formatMonthly(totals.takeHome, currency)}</td>
                  <td>{formatAmount(totals.takeHome, currency, { whole: true })}</td>
                </tr>
              </tbody>
            </table>
          ) : null}
          <p className="sal-field-note">Take-home is before income tax.</p>

          {showLines ? (
            <ul className="sal-check-lines">
              {preview.lines.map((line) => (
                <li key={line.componentId}>
                  <span>
                    <span className={`sal-dot is-${dotClass(line.componentType)}`} />
                    {line.componentName}
                  </span>
                  <strong>{formatMonthly(line.annualAmount, currency)} / month</strong>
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
  const isActive = template?.status === "active";

  const [name, setName] = useState(template?.name ?? "");
  const [description, setDescription] = useState(template?.description ?? "");
  const [currency, setCurrency] = useState(template?.currency ?? "INR");
  const [sampleCtc, setSampleCtc] = useState("");
  const [lines, setLines] = useState<FormTemplateLine[]>(() =>
    mapTemplateLinesToForm(template?.lines),
  );
  const [busy, setBusy] = useState<"draft" | "activate" | "save" | null>(null);
  const [triedSave, setTriedSave] = useState(false);

  const currencyOptions = useMemo(
    () => currencySelectOptions([...countryList.map((c) => c.currencyCode), currency]),
    [countryList, currency],
  );

  const catalogById = useMemo(() => new Map(components.map((c) => [c.id, c])), [components]);
  const activeComponents = useMemo(
    () => components.filter((c) => c.status === "active"),
    [components],
  );

  const typeOf = (line: FormTemplateLine): ComponentType =>
    catalogById.get(line.componentId)?.componentType ?? line.componentType ?? "earning";
  const nameOf = (componentId: string) =>
    catalogById.get(componentId)?.name ??
    lines.find((l) => l.componentId === componentId)?.componentName;

  const sample = Number(sampleCtc);
  const sampleValid = sampleCtc.trim() !== "" && Number.isFinite(sample) && sample > 0;
  const previewInputs = useMemo(() => linesToPreviewInputs(lines, components), [lines, components]);
  const preview = useMemo(
    () => previewCompensation(sampleValid ? sample : 0, previewInputs),
    [sample, sampleValid, previewInputs],
  );
  const structure = useMemo(
    () => previewCompensation(sampleValid ? sample : STRUCTURE_CHECK_CTC, previewInputs),
    [sample, sampleValid, previewInputs],
  );
  const annualById = useMemo(() => {
    const map = new Map<string, number>();
    if (preview.ok) for (const line of preview.lines) map.set(line.componentId, line.annualAmount);
    return map;
  }, [preview]);

  const usedIds = new Set(lines.map((l) => l.componentId));
  const hasRemaining = lines.some((l) => l.calculationMethod === "remaining_of_ctc");
  const balanced = sampleValid && preview.ok && preview.status === "balanced";

  const blockers: string[] = [];
  if (!name.trim()) blockers.push("Give the template a name.");
  if (lines.length === 0) blockers.push("Add at least one item.");
  else if (!structure.ok) blockers.push(structure.message);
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
    if (method === "remaining_of_ctc" && (hasRemaining || component.componentType !== "earning")) {
      method = "percent_of_ctc";
    }
    setLines((current) => [
      ...current,
      {
        componentId: component.id,
        calculationMethod: method,
        percent: component.defaultPercent ?? "",
        amount: component.defaultAmount ?? "",
        referenceComponentId: "",
        componentName: component.name,
        componentType: component.componentType,
        componentStatus: component.status,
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
        calculationMethod: "remaining_of_ctc",
        percent: "",
        amount: "",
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
      description: description.trim() || null,
      currency,
      lines: ordered.map((line, index) => ({
        componentId: line.componentId,
        calculationMethod: line.calculationMethod,
        percent:
          line.calculationMethod === "percent_of_ctc" ||
          line.calculationMethod === "percent_of_component"
            ? Number(line.percent)
            : null,
        amount: line.calculationMethod === "fixed" ? Number(line.amount) : null,
        referenceComponentId:
          line.calculationMethod === "percent_of_component" ? line.referenceComponentId : null,
        sortOrder: index,
      })),
    };
  };

  const save = async (intent: "draft" | "activate" | "save") => {
    setTriedSave(true);
    if (!canSave) return;
    if ((intent === "activate" || intent === "save") && isActive && !sampleValid) {
      showError("Enter a sample CTC on the right. Active templates are re-checked before saving.");
      return;
    }
    if (intent === "activate" && !balanced) return;
    setBusy(intent);
    try {
      let id = template?.id;
      if (!template) {
        const res = await api<{ success: true; data: SalaryTemplate }>(
          "/api/org/payroll/salary-templates",
          { method: "POST", body: JSON.stringify(payload()) },
        );
        id = res.data.id;
      } else {
        await api(`/api/org/payroll/salary-templates/${template.id}`, {
          method: "PUT",
          body: JSON.stringify({ ...payload(), ...(isActive ? { sampleCtc: sample } : {}) }),
        });
      }
      if (intent === "activate" && id && !isActive) {
        await api(`/api/org/payroll/salary-templates/${id}/activate`, {
          method: "POST",
          body: JSON.stringify({ sampleCtc: sample }),
        });
        showSuccess("Template saved and activated. You can now assign it to employees.");
      } else if (!template) {
        showSuccess("Template saved as a draft. Activate it when you're ready to assign it.");
      } else {
        showSuccess("Template updated.");
      }
      await onSaved();
      onClose();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save template.");
    } finally {
      setBusy(null);
    }
  };

  const activateHint = !sampleValid
    ? "Enter a sample CTC to activate."
    : !preview.ok
      ? "Fix the issue on the right to activate."
      : preview.status !== "balanced"
        ? "Items must add up to the full CTC to activate."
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
              A template is a reusable pay breakup. Here you decide how CTC is split; each
              person&apos;s actual CTC is set later under Employee CTC.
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
                <label className="sal-field">
                  <span className="sal-label">
                    Template name <span className="salary-required-star">*</span>
                  </span>
                  <input
                    className="salary-form-input"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Full-time – Standard"
                    aria-invalid={triedSave && !name.trim()}
                  />
                </label>
                <label className="sal-field">
                  <span className="sal-label">Currency</span>
                  <select
                    className="salary-form-select"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                  >
                    {currencyOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label} ({option.value})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sal-field sal-field-wide">
                  <span className="sal-label">Who is it for? (optional)</span>
                  <input
                    className="salary-form-input"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="e.g. Full-time employees in India"
                  />
                </label>
              </div>
            </section>

            <section className="sal-step">
              <div className="sal-step-head">
                <span className="sal-step-num">2</span>
                <div>
                  <h3>Add the pay items</h3>
                  <p>
                    Earnings and employer contributions together make up the CTC. Deductions are
                    taken out of the employee&apos;s pay.
                  </p>
                </div>
              </div>

              {COMPONENT_TYPE_ORDER.map((type) => {
                const info = COMPONENT_TYPE_INFO[type];
                const entries = lines
                  .map((line, index) => ({ line, index }))
                  .filter(({ line }) => typeOf(line) === type);
                const available = activeComponents.filter(
                  (c) => c.componentType === type && !usedIds.has(c.id),
                );
                const anyOfType = activeComponents.some((c) => c.componentType === type);
                return (
                  <div key={type} className={`sal-group is-${dotClass(type)}`}>
                    <div className="sal-group-head">
                      <div>
                        <h4>
                          <span className={`sal-dot is-${dotClass(type)}`} />
                          {info.plural}
                        </h4>
                        <p>{info.hint}</p>
                      </div>
                      {available.length ? (
                        <div className="sal-add-select">
                          <Plus size={14} aria-hidden />
                          <select
                            value=""
                            aria-label={`Add ${info.label.toLowerCase()}`}
                            onChange={(e) => {
                              const picked = catalogById.get(e.target.value);
                              if (picked) addComponent(picked);
                            }}
                          >
                            <option value="">Add {info.label.toLowerCase()}</option>
                            {available.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : null}
                    </div>

                    {entries.length === 0 ? (
                      <p className="sal-group-empty">
                        {anyOfType
                          ? `None added. For example: ${info.examples}.`
                          : `No active ${info.plural.toLowerCase()} yet. Create them under Components.`}
                      </p>
                    ) : (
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
                            onChange={(patch) => updateLine(index, patch)}
                            onRemove={() => removeLine(index)}
                          />
                        ))}
                      </ul>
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
              preview={lines.length ? preview : previewCompensation(0, [])}
              onFillRemaining={hasRemaining ? undefined : fillRemaining}
            />
          </aside>
        </div>

        <div className="sal-builder-foot">
          <div className="sal-foot-hints" aria-live="polite">
            {triedSave && blockers.length ? (
              <span className="sal-foot-error">{blockers[0]}</span>
            ) : !isActive && activateHint && canSave ? (
              <span>{activateHint} You can still save it as a draft.</span>
            ) : isActive ? (
              <span>Saving re-checks this active template with the sample CTC.</span>
            ) : null}
          </div>
          <div className="salary-modal-actions">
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
                  {busy === "activate" ? "Activating…" : "Save & activate"}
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
  onChange: (patch: Partial<FormTemplateLine>) => void;
  onRemove: () => void;
}) {
  const componentChoices = activeComponents.filter(
    (c) => c.componentType === type && (c.id === line.componentId || !usedIds.has(c.id)),
  );
  const currentMissing = !componentChoices.some((c) => c.id === line.componentId);
  const baseChoices = lines.filter(
    (l) =>
      l.componentId &&
      l.componentId !== line.componentId &&
      l.calculationMethod !== "remaining_of_ctc",
  );
  const label = nameOf(line.componentId) ?? "Item";

  const methodAllowed = (method: CalcMethod) => {
    if (method !== "remaining_of_ctc") return true;
    if (type !== "earning") return false;
    return !hasRemaining || line.calculationMethod === "remaining_of_ctc";
  };

  return (
    <li className="sal-line">
      <div className="sal-line-fields">
        <select
          className="salary-form-select sal-line-component"
          value={line.componentId}
          aria-label={`Item ${index + 1}`}
          onChange={(e) => {
            const picked = activeComponents.find((c) => c.id === e.target.value);
            onChange({
              componentId: e.target.value,
              componentName: picked?.name,
              componentType: picked?.componentType,
              componentStatus: picked?.status,
            });
          }}
        >
          {currentMissing ? (
            <option value={line.componentId}>
              {line.componentName ?? "Inactive item"} (inactive)
            </option>
          ) : null}
          {componentChoices.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>

        <select
          className="salary-form-select sal-line-method"
          value={line.calculationMethod}
          aria-label={`How ${label} is calculated`}
          onChange={(e) => onChange({ calculationMethod: e.target.value as CalcMethod })}
        >
          {METHOD_ORDER.map((method) => (
            <option key={method} value={method} disabled={!methodAllowed(method)}>
              {METHOD_INFO[method].label}
            </option>
          ))}
        </select>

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
          <select
            className="salary-form-select sal-line-base"
            value={line.referenceComponentId}
            aria-label={`${label} is a percentage of`}
            onChange={(e) => onChange({ referenceComponentId: e.target.value })}
          >
            <option value="">of which item?</option>
            {baseChoices.map((l) => (
              <option key={l.componentId} value={l.componentId}>
                of {nameOf(l.componentId)}
              </option>
            ))}
          </select>
        ) : null}

        {line.calculationMethod === "fixed" ? (
          <label className="sal-unit-input is-money">
            <span>{currencySymbol(currency)}</span>
            <input
              type="number"
              min={0}
              step="1"
              inputMode="decimal"
              value={line.amount}
              placeholder="e.g. 19200"
              aria-label={`${label} yearly amount`}
              onChange={(e) => onChange({ amount: e.target.value })}
            />
            <span>/ yr</span>
          </label>
        ) : null}
      </div>

      <div className="sal-line-result">
        <strong>{annual !== undefined ? formatMonthly(annual, currency) : "—"}</strong>
        <span>per month</span>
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
        {line.calculationMethod === "remaining_of_ctc" ? " (balances the total)" : ""}
        {annual !== undefined ? ` · ${formatAmount(annual, currency, { whole: true })} a year` : ""}
      </p>
    </li>
  );
}
