import type { LeavePreview } from "../lib/types";

const days = (value: string | number) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0 days";
  const text = Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2)));
  return `${text} ${n === 1 ? "day" : "days"}`;
};

/** Live summary under the apply form: what the request costs and why it cannot be submitted yet. */
export default function LeaveApplySummary({
  preview,
  loading,
  fallbackTypeName,
  issues,
}: {
  preview: LeavePreview | null;
  loading: boolean;
  fallbackTypeName: string;
  issues: string[];
}) {
  const typeName = preview?.leaveType.name ?? fallbackTypeName;
  const paid = Number(preview?.paidDays ?? 0);
  const unpaid = Number(preview?.unpaidDays ?? 0);

  return (
    <div
      className={`la-apply-summary${issues.length ? " has-issues" : ""}`}
      role="status"
      aria-live="polite"
    >
      <strong className="la-apply-summary-title">
        Application for {typeName}
        {preview ? `: ${days(preview.dayCount)}` : ""}
      </strong>
      {preview ? (
        <>
          <p className="la-apply-summary-balance">
            Total: {days(preview.balance.total)} | Used: {days(preview.balance.used)} | Pending:{" "}
            {days(preview.balance.pending)} | Available: {days(preview.balance.available)}
          </p>
          {paid > 0 && unpaid === 0 ? (
            <p className="la-apply-summary-paid">{days(paid)} will be as paid leave.</p>
          ) : null}
          {unpaid > 0 ? (
            <p className="la-apply-summary-unpaid">
              {!preview.leaveType.paid
                ? `${days(unpaid)} will be as unpaid leave.`
                : paid > 0
                  ? `${days(paid)} as paid leave, ${days(unpaid)} more than your available balance.`
                  : `${days(unpaid)} more than your available balance.`}
            </p>
          ) : null}
        </>
      ) : loading ? (
        <p className="la-apply-summary-balance">Checking your balance and the leave rules…</p>
      ) : null}
      {issues.map((issue) => {
        const isNoWorkingDayIssue = issue.startsWith("You cannot apply this leave on ");
        return (
          <p key={issue} className="la-apply-summary-issue">
            {isNoWorkingDayIssue
              ? "This range has no working days. Choose a working day to continue."
              : issue}
          </p>
        );
      })}
    </div>
  );
}
