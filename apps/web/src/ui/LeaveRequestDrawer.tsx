import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  formatDateTime,
  formatDays,
  formatNumber,
  formatRange,
  formatWeekday,
  halfLabel,
  isOngoing,
  personName,
  personSub,
  statusClass,
  statusLabel,
} from "../lib/leave-tracker";
import type { LeaveBalance, LeaveDayBreakdown, LeaveRequest } from "../lib/types";
import Button from "./Button";
import { PersonAvatar } from "./PersonAvatar";

const HISTORY_LIMIT = 50;
const DAYS_PREVIEW = 10;

type Props = {
  request: LeaveRequest;
  today: string;
  canApprove: boolean;
  focusReject?: boolean;
  colorFor: (leaveTypeId: string) => string;
  onSelect: (row: LeaveRequest) => void;
  onDecided: () => void;
  onClose: () => void;
};

const dayLabel = (day: LeaveDayBreakdown) => {
  if (day.kind === "holiday") return day.holidayName ? `Holiday · ${day.holidayName}` : "Holiday";
  if (day.kind === "week_off") return "Week off";
  return day.half ? `Half day, ${halfLabel(day.half)}` : "Full day";
};

const daySummary = (days: LeaveDayBreakdown[]) => {
  const holidays = days.filter((d) => d.kind === "holiday").length;
  const weekOffs = days.filter((d) => d.kind === "week_off").length;
  const parts = [`${days.length} calendar ${days.length === 1 ? "day" : "days"}`];
  if (holidays) parts.push(`${holidays} ${holidays === 1 ? "holiday" : "holidays"}`);
  if (weekOffs) parts.push(`${weekOffs} ${weekOffs === 1 ? "week off" : "week offs"}`);
  return parts.join(" · ");
};

export default function LeaveRequestDrawer({
  request,
  today,
  canApprove,
  focusReject = false,
  colorFor,
  onSelect,
  onDecided,
  onClose,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [detail, setDetail] = useState<LeaveRequest | null>(null);
  const [history, setHistory] = useState<LeaveRequest[] | null>(null);
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [showAllDays, setShowAllDays] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const row = detail && detail.id === request.id ? detail : request;
  const loaded = row === detail;
  const membershipId = request.membershipId;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !deciding) onClose();
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose, deciding]);

  useEffect(() => {
    setShowAllDays(false);
    setNote("");
    setNoteError("");
    let cancelled = false;
    void api<{ success: true; data: LeaveRequest }>(`/api/org/leave/requests/${request.id}`)
      .then((body) => {
        if (!cancelled) setDetail(body.data);
      })
      .catch((err) => {
        if (!cancelled) showError(err instanceof Error ? err.message : "Could not load request.");
      });
    return () => {
      cancelled = true;
    };
  }, [request.id, reloadKey, showError]);

  useEffect(() => {
    let cancelled = false;
    const id = encodeURIComponent(membershipId);
    void Promise.all([
      api<{ success: true; data: LeaveRequest[] }>(
        `/api/org/leave/requests?membershipId=${id}&limit=${HISTORY_LIMIT}`,
      ),
      api<{ success: true; data: LeaveBalance[] }>(`/api/org/leave/balances?membershipId=${id}`),
    ])
      .then(([historyBody, balanceBody]) => {
        if (cancelled) return;
        setHistory(historyBody.data);
        setBalances(balanceBody.data);
      })
      .catch(() => {
        if (cancelled) return;
        setHistory((current) => current ?? []);
        setBalances((current) => current ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [membershipId, reloadKey]);

  useEffect(() => {
    if (focusReject && row.status === "pending") noteRef.current?.focus();
  }, [focusReject, row.status, request.id]);

  const sortedHistory = useMemo(
    () => (history ?? []).toSorted((a, b) => b.startDate.localeCompare(a.startDate)),
    [history],
  );

  const decide = async (action: "approve" | "reject") => {
    const trimmed = note.trim();
    if (action === "reject" && !trimmed) {
      setNoteError("Add a reason so the employee knows why it was rejected.");
      noteRef.current?.focus();
      return;
    }
    setDeciding(action);
    setNoteError("");
    try {
      await api(`/api/org/leave/requests/${row.id}/${action}`, {
        method: "POST",
        body: JSON.stringify(trimmed ? { decisionNote: trimmed } : {}),
      });
      showSuccess(action === "approve" ? "Leave approved." : "Leave rejected.");
      setNote("");
      setReloadKey((k) => k + 1);
      onDecided();
    } catch (err) {
      showError(err instanceof Error ? err.message : `Could not ${action} this request.`);
    } finally {
      setDeciding(null);
    }
  };

  const days = row.days ?? [];
  const visibleDays = showAllDays ? days : days.slice(0, DAYS_PREVIEW);
  const department = row.membership?.departmentName;
  const decided = row.status === "approved" || row.status === "rejected";
  const pendingForMe = canApprove && row.status === "pending";

  return createPortal(
    <div
      className="guide-overlay is-drawer is-pinned"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !deciding) onClose();
      }}
    >
      <aside
        className="guide-modal is-drawer lt-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lt-drawer-title"
      >
        <header className="lt-drawer-head">
          <PersonAvatar
            firstName={row.membership?.firstName ?? personName(row)}
            lastName={row.membership?.lastName ?? undefined}
            avatarUrl={row.membership?.avatarUrl}
            size="lg"
          />
          <div className="lt-drawer-title">
            <h2 id="lt-drawer-title">{personName(row)}</h2>
            <p>{[personSub(row), department].filter(Boolean).join(" · ") || "Employee"}</p>
          </div>
          <button type="button" className="guide-modal-close" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="lt-drawer-body">
          <div className="lt-drawer-tags">
            <span className={`la-status ${statusClass(row.status)}`}>
              {statusLabel(row.status)}
            </span>
            <span className="lt-type">
              <i style={{ background: colorFor(row.leaveTypeId) }} aria-hidden />
              {row.leaveType?.name ?? "Leave"}
            </span>
            {isOngoing(row, today) ? <span className="lt-ongoing">On leave today</span> : null}
          </div>

          <dl className="lt-facts">
            <div>
              <dt>From</dt>
              <dd>
                {formatWeekday(row.startDate, true)}
                {halfLabel(row.startHalfDay) ? <small>{halfLabel(row.startHalfDay)}</small> : null}
              </dd>
            </div>
            <div>
              <dt>To</dt>
              <dd>
                {formatWeekday(row.endDate, true)}
                {halfLabel(row.endHalfDay) ? <small>{halfLabel(row.endHalfDay)}</small> : null}
              </dd>
            </div>
            <div>
              <dt>Leave taken</dt>
              <dd>
                {formatDays(row.dayCount)}
                {days.length > 1 ? <small>{daySummary(days)}</small> : null}
              </dd>
            </div>
            <div>
              <dt>Balance when applied</dt>
              <dd>{formatDays(row.balanceAtSubmit)}</dd>
            </div>
          </dl>

          <section className="lt-drawer-section">
            <h3>Day by day</h3>
            {!loaded ? (
              <p className="muted">Loading…</p>
            ) : (
              <>
                <ul className="lt-days">
                  {visibleDays.map((day) => (
                    <li key={day.date} className={`is-${day.kind}`}>
                      <span className="lt-days-date">{formatWeekday(day.date)}</span>
                      <span className="lt-days-label">{dayLabel(day)}</span>
                      <span className="lt-days-units">
                        {day.kind === "leave" ? formatNumber(day.units) : "—"}
                      </span>
                    </li>
                  ))}
                </ul>
                {days.length > DAYS_PREVIEW ? (
                  <button
                    type="button"
                    className="text-btn lt-more"
                    onClick={() => setShowAllDays((v) => !v)}
                  >
                    {showAllDays ? "Show fewer days" : `Show all ${days.length} days`}
                  </button>
                ) : null}
              </>
            )}
          </section>

          <section className="lt-drawer-section">
            <h3>Reason</h3>
            <p className={row.reason ? "" : "muted"}>{row.reason || "No reason given."}</p>
          </section>

          <section className="lt-drawer-section">
            <h3>Request history</h3>
            <ol className="lt-timeline">
              <li>
                <strong>Applied</strong>
                <span>{formatDateTime(row.createdAt)}</span>
              </li>
              {decided ? (
                <li className={row.status === "rejected" ? "is-rejected" : "is-approved"}>
                  <strong>
                    {row.status === "approved" ? "Approved" : "Rejected"}
                    {row.approvedByName ? ` by ${row.approvedByName}` : ""}
                  </strong>
                  {row.approvedAt ? <span>{formatDateTime(row.approvedAt)}</span> : null}
                  {row.decisionNote ? <em>“{row.decisionNote}”</em> : null}
                </li>
              ) : null}
              {row.status === "pending" ? (
                <li className="is-pending">
                  <strong>Waiting for approval</strong>
                  <span>{pendingForMe ? "Approve or reject it below." : "Not decided yet."}</span>
                </li>
              ) : null}
              {row.status === "cancelled" ? (
                <li className="is-muted">
                  <strong>
                    Cancelled{row.cancelledByName ? ` by ${row.cancelledByName}` : ""}
                  </strong>
                  {row.cancelledAt ? <span>{formatDateTime(row.cancelledAt)}</span> : null}
                  {row.cancelReason ? <em>“{row.cancelReason}”</em> : null}
                </li>
              ) : null}
            </ol>
          </section>

          <section className="lt-drawer-section">
            <h3>Leave balance</h3>
            {!balances ? (
              <p className="muted">Loading…</p>
            ) : balances.length ? (
              <table className="lt-balances">
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>Available</th>
                    <th>Used</th>
                    <th>Pending</th>
                  </tr>
                </thead>
                <tbody>
                  {balances.map((balance) => (
                    <tr
                      key={balance.leaveTypeId}
                      className={balance.leaveTypeId === row.leaveTypeId ? "is-current" : ""}
                    >
                      <td>
                        <span className="lt-type">
                          <i style={{ background: colorFor(balance.leaveTypeId) }} aria-hidden />
                          {balance.leaveTypeName}
                        </span>
                      </td>
                      <td>
                        <strong>{formatNumber(balance.available ?? balance.balance)}</strong>
                      </td>
                      <td>{formatNumber(balance.used ?? 0)}</td>
                      <td>{formatNumber(balance.pending ?? 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted">No leave balances set up for this employee.</p>
            )}
          </section>

          <section className="lt-drawer-section">
            <h3>
              All leave by {row.membership?.firstName || personName(row)}
              {history ? <span className="lt-count">{history.length}</span> : null}
            </h3>
            {!history ? (
              <p className="muted">Loading…</p>
            ) : sortedHistory.length ? (
              <>
                <ul className="lt-history">
                  {sortedHistory.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={item.id === row.id ? "is-current" : ""}
                        aria-current={item.id === row.id ? "true" : undefined}
                        onClick={() => item.id !== row.id && onSelect(item)}
                      >
                        <span className="lt-type">
                          <i style={{ background: colorFor(item.leaveTypeId) }} aria-hidden />
                          {item.leaveType?.name ?? "Leave"}
                        </span>
                        <span className="lt-history-dates">
                          {formatRange(item.startDate, item.endDate)}
                          <small>{formatDays(item.dayCount)}</small>
                        </span>
                        <span className={`la-status ${statusClass(item.status)}`}>
                          {statusLabel(item.status)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {history.length >= HISTORY_LIMIT ? (
                  <p className="muted lt-note">Showing the latest {HISTORY_LIMIT} requests.</p>
                ) : null}
              </>
            ) : (
              <p className="muted">No other leave on record.</p>
            )}
          </section>
        </div>

        <footer className="lt-drawer-foot">
          {pendingForMe ? (
            <div className="lt-decide">
              <label className="lt-decide-note">
                <span>
                  Note <small>(required to reject)</small>
                </span>
                <textarea
                  ref={noteRef}
                  rows={2}
                  maxLength={500}
                  value={note}
                  placeholder="Add a note for the employee"
                  aria-invalid={noteError ? true : undefined}
                  onChange={(event) => {
                    setNote(event.target.value);
                    if (noteError) setNoteError("");
                  }}
                />
                {noteError ? <span className="field-error">{noteError}</span> : null}
              </label>
              <div className="lt-decide-actions">
                <button
                  type="button"
                  className="btn-danger-outline"
                  disabled={Boolean(deciding)}
                  onClick={() => void decide("reject")}
                >
                  <X size={15} aria-hidden />
                  {deciding === "reject" ? "Rejecting…" : "Reject"}
                </button>
                <Button
                  type="button"
                  disabled={Boolean(deciding)}
                  onClick={() => void decide("approve")}
                >
                  <Check size={15} aria-hidden />
                  {deciding === "approve" ? "Approving…" : "Approve"}
                </Button>
              </div>
            </div>
          ) : (
            <Button type="button" variant="ghost" onClick={onClose}>
              Close
            </Button>
          )}
        </footer>
      </aside>
    </div>,
    document.body,
  );
}
