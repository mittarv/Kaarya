import { useState } from "react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { slabProblem, type TdsYear } from "../lib/salary-tds";
import FieldLabel from "./FieldLabel";
import FormModal from "./FormModal";
import Select from "./Select";
import SlabRows from "./SlabRows";

type Props = { years: TdsYear[]; onClose: () => void; onSaved: () => Promise<void> };

const formFor = ({ settings }: TdsYear) => ({
  standardDeduction: String(settings.standardDeduction),
  taxFreeLimit: String(settings.taxFreeLimit),
  cess: String(settings.cess),
  slabs: settings.slabs.map((slab) => ({
    upTo: slab.upTo === null ? "" : String(slab.upTo),
    rate: String(slab.rate),
  })),
});

/** Standard deduction, slabs and cess for one tax year. */
export default function TdsSettingsModal({ years, onClose, onSaved }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [year, setYear] = useState(years[0]!);
  const [form, setForm] = useState(() => formFor(years[0]!));
  const [busy, setBusy] = useState(false);
  const problem = slabProblem(form.slabs);
  const copiedFrom = years.find((row) => row.year === year.settingsYear)?.label;

  const save = async () => {
    setBusy(true);
    try {
      await api("/api/org/payroll/salary-components/tds/settings", {
        method: "PUT",
        body: JSON.stringify({
          year: year.year,
          settings: {
            standardDeduction: Number(form.standardDeduction),
            taxFreeLimit: Number(form.taxFreeLimit),
            cess: Number(form.cess),
            slabs: form.slabs.map((slab, index) => ({
              upTo: index === form.slabs.length - 1 ? null : Number(slab.upTo),
              rate: Number(slab.rate),
            })),
          },
        }),
      });
      showSuccess(`TDS saved for ${year.label}. Recalculate draft payrolls to use it.`);
      await onSaved();
      onClose();
    } catch (err) {
      showError(err instanceof ApiError ? err.message : "Could not save TDS.");
    } finally {
      setBusy(false);
    }
  };

  const amount = (key: "standardDeduction" | "taxFreeLimit" | "cess", label: string) => (
    <div className="sal-field">
      <FieldLabel required htmlFor={`tds-${key}`}>
        {label}
      </FieldLabel>
      <span className="sal-unit-input is-wide">
        {key === "cess" ? null : <span>₹</span>}
        <input
          id={`tds-${key}`}
          type="number"
          min="0"
          max={key === "cess" ? 100 : 1e12}
          step="any"
          required
          value={form[key]}
          onChange={(e) => setForm({ ...form, [key]: e.target.value })}
        />
        {key === "cess" ? <span>%</span> : null}
      </span>
    </div>
  );

  return (
    <FormModal
      open
      portal
      title="Edit TDS (India)"
      description="New tax regime. Payslips that are already finalized do not change."
      className="tds-settings-modal"
      busy={busy}
      submitDisabled={Boolean(problem)}
      onClose={onClose}
      onSubmit={save}
    >
      <div className="sal-field">
        <span className="sal-label">Tax year</span>
        <Select
          aria-label="Tax year"
          value={String(year.year)}
          options={years.map((row) => ({ value: String(row.year), label: row.label }))}
          onChange={(value) => {
            const next = years.find((row) => String(row.year) === value)!;
            setYear(next);
            setForm(formFor(next));
          }}
        />
        {year.settingsYear < year.year ? (
          <p className="sal-field-note">
            Nothing is saved for this year yet. These are the {copiedFrom ?? "earlier"} values.
          </p>
        ) : null}
      </div>
      <div className="sal-basics-grid">
        {amount("standardDeduction", "Standard deduction")}
        {amount("taxFreeLimit", "No tax if taxable pay is up to")}
        {amount("cess", "Health and education cess")}
      </div>

      <SlabRows
        slabs={form.slabs.map((slab) => ({ upTo: slab.upTo, value: slab.rate }))}
        valueLabel="Tax rate"
        unit="%"
        problem={problem}
        onChange={(slabs) =>
          setForm({ ...form, slabs: slabs.map(({ upTo, value }) => ({ upTo, rate: value })) })
        }
      />
    </FormModal>
  );
}
