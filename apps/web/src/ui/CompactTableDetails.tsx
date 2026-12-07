import type { ReactNode } from "react";

type Detail = { label: string; value: ReactNode };

export default function CompactTableDetails({ items }: { items: Detail[] }) {
  return (
    <dl className="compact-table-details">
      {items.map(({ label, value }) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
