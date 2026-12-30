import type { TdsForm, TdsInfo } from "../lib/salary-tds";

type Props = {
  info: TdsInfo;
  form: TdsForm;
  /** Details are saved, but this viewer may not see them and has not started new ones. */
  hidden: boolean;
  onChange: (form: TdsForm) => void;
};

/** One person's TDS details inside the assign CTC form. */
export default function TdsFields({ info, form, hidden, onChange }: Props) {
  const set = (patch: Partial<TdsForm>) => onChange({ ...form, ...patch });
  const amount = (key: "ownPay" | "ownTax" | "previousPay" | "previousTax", label: string) => (
    <label className="sal-field">
      <span className="sal-label">{label}</span>
      <span className="sal-unit-input is-wide">
        <span>₹</span>
        <input
          type="number"
          min="0"
          step="any"
          placeholder="0"
          value={form[key]}
          onChange={(e) => set({ [key]: e.target.value })}
        />
      </span>
    </label>
  );

  if (hidden) {
    return (
      <>
        <p className="sal-field-note">
          Amounts are already saved for this person and stay as they are. You don&apos;t have
          permission to see them.
        </p>
        <button type="button" className="sal-btn-secondary" onClick={() => onChange(form)}>
          Replace with new details
        </button>
      </>
    );
  }

  return (
    <div className="tds-fields">
      <div>
        <span className="sal-label">Paid by us before Kaarya, in {info.yearLabel}</span>
        <p className="sal-field-note">
          {info.missingMonths.length
            ? `No finalized payslip for ${info.missingMonths.join(", ")}. If we paid salary then, add it here.`
            : "Every past month has a payslip. Leave these empty."}
        </p>
      </div>
      <div className="sal-basics-grid">
        {amount("ownPay", "Taxable salary we paid")}
        {amount("ownTax", "TDS we already deducted")}
      </div>

      {info.joinedThisYear && !form.fromOtherCompany ? (
        <p className="sal-field-note tds-reminder">
          This person joined during this tax year. Did they work at another company before?
        </p>
      ) : null}
      <label className="check">
        <input
          type="checkbox"
          checked={form.fromOtherCompany}
          onChange={(e) => set({ fromOtherCompany: e.target.checked })}
        />
        <span>This person came from another company this tax year</span>
      </label>
      {form.fromOtherCompany ? (
        <>
          <div className="sal-basics-grid">
            <label className="sal-field">
              <span className="sal-label">Previous company</span>
              <input
                type="text"
                className="salary-form-input"
                maxLength={120}
                value={form.previousCompany}
                onChange={(e) => set({ previousCompany: e.target.value })}
              />
            </label>
            {amount("previousPay", "Gross earnings there")}
            {amount("previousTax", "TDS they already deducted")}
          </div>
          <p className="sal-field-note">
            Gross earnings from April until they left, before any standard deduction. We tax both
            salaries together, then take off the TDS they already deducted.
          </p>
        </>
      ) : null}
    </div>
  );
}
