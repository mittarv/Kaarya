import TextInput from "./TextInput";

export type AllowanceType = { id: string; name: string; annualAllowance: number };

export default function LeaveAllowanceFields({
  types,
  values,
  onChange,
  loading,
}: {
  types: AllowanceType[];
  values: Record<string, string>;
  onChange: (id: string, value: string) => void;
  loading: boolean;
}) {
  return (
    <section className="leave-allowance-fields" aria-label="Leave days by type">
      <h3>Leave days by type</h3>
      <p className="field-help-text">
        Leave blank to use the leave policy default. Enter 0 to give no days. Job title values take
        priority over employee type values.
      </p>
      {loading ? <p className="field-help-text">Loading leave types…</p> : null}
      {!loading && !types.length ? (
        <p className="field-help-text">Add a leave type in Policies to set its days here.</p>
      ) : null}
      <div className="leave-allowance-list">
        {types.map((type) => (
          <label className="leave-allowance-row" key={type.id}>
            <span>{type.name}</span>
            <span className="field-help-text">Default: {type.annualAllowance} days</span>
            <TextInput
              type="number"
              min="0"
              max="366"
              step="1"
              placeholder="Default"
              aria-label={`${type.name} leave days`}
              value={values[type.id] ?? ""}
              onChange={(event) => onChange(type.id, event.target.value)}
            />
          </label>
        ))}
      </div>
    </section>
  );
}
