import type { ReactNode } from "react";

export type DetailItem = { label: string; value: ReactNode; className?: string };

export default function DetailList({
  items,
  className,
}: {
  items: readonly DetailItem[];
  className?: string;
}) {
  if (!items.length) return null;
  return (
    <dl className={["detail-list", className].filter(Boolean).join(" ")}>
      {items.map(({ label, value, className }) => (
        <div key={label} className={className}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
