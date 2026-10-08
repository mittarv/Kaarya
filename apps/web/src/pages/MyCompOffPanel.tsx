import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarOff, Info, Plus } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  COMP_OFF_STATE_LABELS,
  COMP_OFF_STATUS_LABELS,
  compOffDurationLabel,
  filterCompOffRequests,
  formatCompOffDays,
  type CompOffFilters,
} from "../lib/comp-off";
import type { CompOffRequest, CompOffSummary } from "../lib/types";
import CompOffRequestModal from "../ui/CompOffRequestModal";
import ConfirmDialog from "../ui/ConfirmDialog";
import LoadingMark from "../ui/LoadingMark";

const formatDay = (iso: string | null | undefined) =>
  iso
    ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "—";

const statusPill = (status: CompOffRequest["status"]) =>
  status === "approved"
    ? "is-approved"
    : status === "pending"
      ? "is-pending"
      : status === "rejected"
        ? "is-absent"
        : "is-leave";

const statePill = (state: string | null | undefined) =>
  state === "active" ? "is-approved" : state === "expired" ? "is-absent" : "is-leave";

/** Employee comp-off tab: balance, request form and request history. */
export default function MyCompOffPanel() {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<CompOffSummary | null>(null);
  const [rows, setRows] = useState<CompOffRequest[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [withdrawId, setWithdrawId] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState(false);
  const [viewing, setViewing] = useState<CompOffRequest | null>(null);
  const [filters, setFilters] = useState<CompOffFilters>({ query: "", status: "", state: "" });

  const load = useCallback(async () => {
    try {
      const [summaryBody, listBody] = await Promise.all([
        api<{ success: true; data: CompOffSummary }>("/api/org/leave/comp-off/summary"),
        api<{ success: true; data: CompOffRequest[] }>(
          "/api/org/leave/comp-off/requests?mine=true",
        ),
      ]);
      setSummary(summaryBody.data);
      setRows(listBody.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load comp off.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => filterCompOffRequests(rows, filters), [rows, filters]);

  const withdraw = async () => {
    if (!withdrawId) return;
    setWithdrawing(true);
    try {
      await api(`/api/org/leave/comp-off/requests/${withdrawId}/cancel`, { method: "POST" });
      showSuccess("Comp-off request withdrawn.");
      setWithdrawId(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not withdraw the request.");
    } finally {
      setWithdrawing(false);
    }
  };

  if (loading) return <LoadingMark label="Loading comp off" />;

  if (!summary?.enabled) {
    return (
      <div className="la-empty-panel">
        <CalendarOff size={32} style={{ color: "#94a3b8" }} />
        <h3>Comp off isn't set up yet</h3>
        <p>Your HR team needs to turn on comp off for a leave type before you can request it.</p>
      </div>
    );
  }

  const cards = [
    { label: "Available", value: summary.available, stripe: "stripe-green" },
    { label: "Waiting for approval", value: summary.pendingRequested, stripe: "stripe-orange" },
    { label: "Used", value: summary.used, stripe: "stripe-blue" },
    { label: "Expired", value: summary.expired, stripe: "stripe-purple" },
  ];

  return (
    <div className="org-stack org-stack-compact la-comp-off-panel">
      <div className="la-apply-row">
        <button type="button" className="la-btn-primary" onClick={() => setModalOpen(true)}>
          <Plus size={16} strokeWidth={2.4} aria-hidden />
          <span>Request comp off</span>
        </button>
      </div>

      <section className="la-balance-four-grid">
        {cards.map((card) => (
          <article key={card.label} className={`la-card-stripe ${card.stripe}`}>
            <div className="la-stripe-top">
              <div className="la-stripe-title-row">
                <span className="la-stripe-title">{card.label}</span>
              </div>
            </div>
            <div className="la-stripe-body">
              <p className="la-stripe-avail">
                <strong>{formatCompOffDays(card.value)}</strong>
              </p>
            </div>
          </article>
        ))}
      </section>

      <div className="att-info-notice-box">
        <Info size={16} aria-hidden />
        <p>
          Comp off stays valid for {summary.leaveType.validityDays} days from the day you worked.
          {summary.nextExpiry
            ? ` Your next comp off expires on ${formatDay(summary.nextExpiry)}.`
            : ""}{" "}
          To use it, apply for {summary.leaveType.name} leave from the Leave tab.
        </p>
      </div>

      <div className="att-history-card">
        <div className="att-history-header-row">
          <h3>Comp-off history</h3>
          <div className="att-filters-group">
            <select
              className="att-filter-dropdown"
              value={filters.status}
              aria-label="Approval status"
              onChange={(event) =>
                setFilters((c) => ({
                  ...c,
                  status: event.target.value as CompOffFilters["status"],
                }))
              }
            >
              <option value="">All approval statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="cancelled">Withdrawn</option>
            </select>
            <select
              className="att-filter-dropdown"
              value={filters.state}
              aria-label="Comp-off status"
              onChange={(event) =>
                setFilters((c) => ({ ...c, state: event.target.value as CompOffFilters["state"] }))
              }
            >
              <option value="">All comp-off statuses</option>
              <option value="active">Active</option>
              <option value="used">Used</option>
              <option value="expired">Expired</option>
            </select>
          </div>
        </div>

        {visible.length ? (
          <div className="att-table-container">
            <table className="att-custom-table">
              <thead>
                <tr>
                  <th>Worked on</th>
                  <th>Duration</th>
                  <th>Valid till</th>
                  <th>Credit / used</th>
                  <th>Reason</th>
                  <th>Approval status</th>
                  <th>Comp-off status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr key={row.id}>
                    <td className="att-td-date">{formatDay(row.workDate)}</td>
                    <td>{compOffDurationLabel(row.dayPortion)}</td>
                    <td>{formatDay(row.credit?.expiresOn)}</td>
                    <td>
                      {row.credit
                        ? `${formatCompOffDays(row.credit.amount)} / ${formatCompOffDays(row.credit.used)}`
                        : "—"}
                    </td>
                    <td className="la-reason-cell" title={row.reason}>
                      {row.reason}
                    </td>
                    <td>
                      <span className={`att-badge-pill ${statusPill(row.status)}`}>
                        {COMP_OFF_STATUS_LABELS[row.status]}
                      </span>
                    </td>
                    <td>
                      {row.credit?.state ? (
                        <span className={`att-badge-pill ${statePill(row.credit.state)}`}>
                          {COMP_OFF_STATE_LABELS[row.credit.state]}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {row.status === "pending" ? (
                        <button
                          type="button"
                          className="la-btn-withdraw-outline"
                          onClick={() => setWithdrawId(row.id)}
                        >
                          Withdraw
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="text-btn"
                          style={{ fontSize: "0.8rem" }}
                          onClick={() => setViewing(row)}
                        >
                          View
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="la-empty-panel">
            <CalendarOff size={32} style={{ color: "#94a3b8" }} />
            <h3>No comp-off requests</h3>
            <p>
              {rows.length
                ? "No comp-off requests match the selected filters."
                : "Worked on a weekend or holiday? Request comp off for that day."}
            </p>
          </div>
        )}
      </div>

      <CompOffRequestModal
        open={modalOpen}
        validityDays={summary.leaveType.validityDays}
        leaveTypeName={summary.leaveType.name}
        onClose={() => setModalOpen(false)}
        onSubmitted={() => void load()}
      />

      <ConfirmDialog
        open={Boolean(withdrawId)}
        title="Withdraw comp-off request?"
        description="Your approver will no longer see it. You can request comp off for this day again later."
        confirmLabel="Withdraw"
        danger
        busy={withdrawing}
        onClose={() => !withdrawing && setWithdrawId(null)}
        onConfirm={() => void withdraw()}
      />

      <ConfirmDialog
        open={Boolean(viewing)}
        title={viewing ? `Comp off for ${formatDay(viewing.workDate)}` : ""}
        description={
          viewing
            ? [
                `${compOffDurationLabel(viewing.dayPortion)} · ${COMP_OFF_STATUS_LABELS[viewing.status]}`,
                viewing.reviewedByName ? `Reviewed by ${viewing.reviewedByName}` : null,
                viewing.decisionNote ? `Note: ${viewing.decisionNote}` : null,
                viewing.credit?.expiresOn
                  ? `Valid till ${formatDay(viewing.credit.expiresOn)}`
                  : null,
              ]
                .filter(Boolean)
                .join(". ")
            : undefined
        }
        confirmLabel="Close"
        onClose={() => setViewing(null)}
        onConfirm={() => setViewing(null)}
      />
    </div>
  );
}
