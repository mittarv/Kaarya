import { Plus, Trash2 } from "lucide-react";
import { formatAmount } from "../lib/salary-structure";

export type SlabRow = { upTo: string; value: string };

type Props = {
  slabs: SlabRow[];
  valueLabel: string;
  unit: "%" | "₹";
  problem: string | null;
  onChange: (slabs: SlabRow[]) => void;
};

/** Editable slabs. The last one has no upper limit. */
export default function SlabRows({ slabs, valueLabel, unit, problem, onChange }: Props) {
  const setSlab = (index: number, patch: Partial<SlabRow>) =>
    onChange(slabs.map((slab, i) => (i === index ? { ...slab, ...patch } : slab)));

  return (
    <>
      <div className="tds-slabs" role="group" aria-label="Slabs">
        <span className="sal-label">From</span>
        <span className="sal-label">Up to</span>
        <span className="sal-label">{valueLabel}</span>
        <span />
        {slabs.map((slab, index) => {
          const last = index === slabs.length - 1;
          const from = index === 0 ? 0 : Number(slabs[index - 1]!.upTo);
          return (
            // eslint-disable-next-line react/no-array-index-key
            <div className="tds-slab" key={index}>
              <span>{formatAmount(from, "INR")}</span>
              {last ? (
                <span>No limit</span>
              ) : (
                <span className="sal-unit-input is-wide">
                  <span>₹</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    aria-label={`Slab ${index + 1} up to`}
                    value={slab.upTo}
                    onChange={(e) => setSlab(index, { upTo: e.target.value })}
                  />
                </span>
              )}
              <span className="sal-unit-input is-wide">
                {unit === "₹" ? <span>₹</span> : null}
                <input
                  type="number"
                  min="0"
                  max={unit === "%" ? 100 : 2_500}
                  step="any"
                  required
                  aria-label={`Slab ${index + 1} ${valueLabel.toLowerCase()}`}
                  value={slab.value}
                  onChange={(e) => setSlab(index, { value: e.target.value })}
                />
                {unit === "%" ? <span>%</span> : null}
              </span>
              {last ? null : (
                <button
                  type="button"
                  className="salary-action-deactivate"
                  aria-label={`Remove slab ${index + 1}`}
                  onClick={() => onChange(slabs.filter((_, i) => i !== index))}
                >
                  <Trash2 size={14} aria-hidden />
                </button>
              )}
            </div>
          );
        })}
      </div>
      <button
        type="button"
        className="sal-btn-secondary tds-add"
        disabled={slabs.length >= 12}
        onClick={() =>
          onChange([...slabs.slice(0, -1), { upTo: "", value: "" }, slabs[slabs.length - 1]!])
        }
      >
        <Plus size={15} aria-hidden /> Add slab
      </button>
      {problem ? (
        <p className="sal-foot-hints sal-foot-error" role="status">
          {problem}
        </p>
      ) : null}
    </>
  );
}
