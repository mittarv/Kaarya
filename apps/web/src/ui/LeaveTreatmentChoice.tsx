export type LeaveTreatment = "carry" | "reset";

/** Carry forward or Reset, with what each one does. Used wherever a change touches leave. */
export default function LeaveTreatmentChoice({
  value,
  carry,
  reset,
  onChange,
}: {
  /** Empty until chosen. */
  value: LeaveTreatment | "";
  carry: string;
  reset: string;
  onChange: (next: LeaveTreatment) => void;
}) {
  return (
    <div className="leave-treatment" role="radiogroup" aria-label="Leave balances">
      {(
        [
          ["carry", "Carry forward", carry],
          ["reset", "Reset", reset],
        ] as const
      ).map(([id, title, text]) => (
        <label key={id} className={`sal-template-option${value === id ? " is-selected" : ""}`}>
          <input
            type="radio"
            name="leave-treatment"
            value={id}
            checked={value === id}
            onChange={() => onChange(id)}
          />
          <span className="sal-template-option-name">{title}</span>
          <span className="sal-template-option-meta">{text}</span>
        </label>
      ))}
    </div>
  );
}
