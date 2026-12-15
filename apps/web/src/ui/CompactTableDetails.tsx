import DetailList, { type DetailItem } from "./DetailList";

export default function CompactTableDetails({ items }: { items: readonly DetailItem[] }) {
  return <DetailList items={items} className="compact-table-details" />;
}
