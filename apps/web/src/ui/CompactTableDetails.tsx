import type { ReactNode } from "react";

type Detail = { label: string; value: ReactNode; className?: string };

export default function CompactTableDetails({ items }: { items: Detail[] }) {
  return (
    <dl className="compact-table-details">
      {items.map(({ label, value, className }) => (
        <div key={label} className={className}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
