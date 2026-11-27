import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, Receipt } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { formatDmy } from "../lib/dates";
import LoadingMark from "../ui/LoadingMark";
import PagedTable from "../ui/PagedTable";

type ClaimRow = {
  id: string;
  status: string;
  title: string;
  currency: string;
  amountClaimed: string;
  submittedAt: string | null;
  createdAt: string;
  membership?: {
    id: string;
    name: string;
    employeeNumber: string | null;
    department: string | null;
  };
  category?: { name: string };
};

const AWAITING_REVIEW = new Set(["submitted", "under_review"]);

const STATUS_LABEL: Record<string, string> = {
  submitted: "Pending",
  under_review: "Under review",
};

const formatAmount = (amount: string, currency: string) => {
  const value = Number(amount);
  if (!Number.isFinite(value)) return `${currency} ${amount}`;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
};

/**
 * Reimbursement claims waiting on review, listed in Approvals under Finance. Review itself
 * stays on the Reimbursement screen, which owns the multi-step approval and payout flow.
 */
export default function ReimbursementApprovalsPanel({
  reimbursementPath,
  onCountChange,
}: {
  reimbursementPath: string;
  onCountChange?: (count: number) => void;
}) {
  const { showError } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<ClaimRow[]>([]);

  useEffect(() => {
    let cancelled = false;
    api<{ success: true; data: ClaimRow[] }>("/api/org/payroll/reimbursement-claims")
      .then((res) => {
        if (cancelled) return;
        const awaiting = (res.data ?? [])
          .filter((row) => AWAITING_REVIEW.has(row.status))
          .sort((a, b) =>
            (a.submittedAt ?? a.createdAt).localeCompare(b.submittedAt ?? b.createdAt),
          );
        setRows(awaiting);
        onCountChange?.(awaiting.length);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Could not load reimbursement claims.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [onCountChange, showError]);

  if (loading) {
    return (
      <div className="la-empty-state">
        <LoadingMark label="Loading reimbursement claims" />
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="la-empty-state">
        <Receipt size={28} aria-hidden />
        <strong className="la-empty-title">No claims waiting for review</strong>
        <p className="la-empty-message">New reimbursement claims will appear here.</p>
      </div>
    );
  }

  return (
    <PagedTable items={rows} resetKey={rows.length} itemLabel="claims" className="data-table-wrap">
      {(pageRows) => (
        <table className="data-table la-table">
          <thead>
            <tr>
              <th>Employee</th>
              <th>Claim</th>
              <th>Amount</th>
              <th>Submitted</th>
              <th>Status</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => (
              <tr key={row.id}>
                <td>
                  <strong>{row.membership?.name || "Employee"}</strong>
                  <div className="muted">
                    {[row.membership?.employeeNumber, row.membership?.department]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </td>
                <td>
                  {row.title || row.category?.name || "Reimbursement"}
                  {row.title && row.category?.name ? (
                    <div className="muted">{row.category.name}</div>
                  ) : null}
                </td>
                <td>{formatAmount(row.amountClaimed, row.currency)}</td>
                <td>{formatDmy(row.submittedAt ?? row.createdAt)}</td>
                <td>{STATUS_LABEL[row.status] ?? row.status}</td>
                <td>
                  <Link className="btn-secondary la-inline-link" to={reimbursementPath}>
                    <ExternalLink size={14} aria-hidden />
                    <span>Open in Reimbursement</span>
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PagedTable>
  );
}
