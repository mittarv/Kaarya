import TextInput from "./TextInput";

export type AllowanceType = { id: string; name: string; annualAllowance: number };

export default function LeaveAllowanceFields({
  types,
  values,
  onChange,
  loading,
  scopeKind,
}: {
  types: AllowanceType[];
  values: Record<string, string>;
  onChange: (id: string, value: string) => void;
  loading: boolean;
  scopeKind: "employee-type" | "job-title";
}) {
  return (
    <section className="leave-allowance-fields" aria-label="Leave days by type">
      <h3>Leave days by type</h3>
      <p className="field-help-text">
        {scopeKind === "employee-type"
          ? "Enter days for each leave type this employee type can use. Blank types are unavailable."
          : "Enter days to override the employee type. Blank types keep the employee type assignment; leave types unassigned there remain unavailable."}
      </p>
      {loading ? <p className="field-help-text">Loading leave types…</p> : null}
      {!loading && !types.length ? (
        <p className="field-help-text">Add a leave type in Policies to set its days here.</p>
      ) : null}
      <div className="leave-allowance-list">
        {types.map((type) => (
          <label className="leave-allowance-row" key={type.id}>
            <span>{type.name}</span>
            <TextInput
              type="number"
              min="0"
              max="366"
              step="1"
              placeholder="Not assigned"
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
