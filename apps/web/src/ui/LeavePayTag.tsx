/** Paid / Unpaid pill shown beside a leave type name. Renders nothing when pay is unknown. */
export default function LeavePayTag({ paid }: { paid?: boolean | null }) {
  if (typeof paid !== "boolean") return null;
  return (
    <span className={`leave-pay-tag ${paid ? "is-paid" : "is-unpaid"}`}>
      {paid ? "Paid" : "Unpaid"}
    </span>
  );
}
