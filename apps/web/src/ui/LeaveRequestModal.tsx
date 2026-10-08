import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  formatDateTime,
  formatDay,
  formatDays,
  formatNumber,
  formatRange,
  formatWeekday,
  fromIso,
  halfLabel,
  halfNote,
  isOngoing,
  personName,
  personSub,
  statusClass,
  statusLabel,
} from "../lib/leave-tracker";
import type { LeaveBalance, LeaveDayBreakdown, LeaveRequest } from "../lib/types";
import Button from "./Button";
import { PersonAvatar } from "./PersonAvatar";

const HISTORY_LIMIT = 100;
const OVERLAP_PREVIEW = 8;

type HistoryTab = "all" | "upcoming" | "past" | "pending";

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
  if (day.kind === "holiday") return day.holidayName ?? "Holiday";
  if (day.kind === "week_off") return "Week off";
  return day.half ? `Half day, ${halfLabel(day.half)}` : "Full day";
};

const dayKindLabel = (day: LeaveDayBreakdown) =>
  day.kind === "holiday" ? "Holiday" : day.kind === "week_off" ? "Not counted" : "Leave";

const daysBetween = (fromDate: string, toDate: string) =>
  Math.round((fromIso(toDate).getTime() - fromIso(fromDate).getTime()) / 86_400_000);

const noticeText = (row: LeaveRequest) => {
  const gap = daysBetween(row.createdAt.slice(0, 10), row.startDate);
  if (gap > 0) return `${gap} ${gap === 1 ? "day" : "days"} ahead`;
  if (gap === 0) return "Same day";
  return `${-gap} ${gap === -1 ? "day" : "days"} after it started`;
};

export default function LeaveRequestModal({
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
  const [overlap, setOverlap] = useState<LeaveRequest[] | null>(null);
  const [historyTab, setHistoryTab] = useState<HistoryTab>("all");
  const [showAllOverlap, setShowAllOverlap] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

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
    setNote("");
    setNoteError("");
    setShowAllOverlap(false);
    bodyRef.current?.scrollTo({ top: 0 });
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
    setOverlap(null);
    void api<{ success: true; data: LeaveRequest[] }>(
      `/api/org/leave/requests?from=${request.startDate}&to=${request.endDate}&limit=200`,
    )
      .then((body) => {
        if (!cancelled) setOverlap(body.data);
      })
      .catch(() => {
        if (!cancelled) setOverlap([]);
      });
    return () => {
      cancelled = true;
    };
  }, [request.startDate, request.endDate, reloadKey]);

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

  const year = today.slice(0, 4);
  const yearStats = useMemo(() => {
    const list = history ?? [];
    const inYear = list.filter((r) => r.startDate.slice(0, 4) === year);
    const taken = inYear
      .filter((r) => r.status === "approved" && r.startDate <= today)
      .reduce((sum, r) => sum + Number(r.dayCount), 0);
    return {
      taken,
      upcoming: list.filter(
        (r) => (r.status === "approved" || r.status === "pending") && r.startDate > today,
      ).length,
      pending: list.filter((r) => r.status === "pending").length,
      requests: inYear.length,
    };
  }, [history, year, today]);

  const historyGroups = useMemo(() => {
    const sorted = (history ?? []).toSorted((a, b) => b.startDate.localeCompare(a.startDate));
    return {
      all: sorted,
      upcoming: sorted
        .filter((r) => r.startDate > today && r.status !== "rejected" && r.status !== "cancelled")
        .toReversed(),
      past: sorted.filter((r) => r.endDate < today),
      pending: sorted.filter((r) => r.status === "pending"),
    };
  }, [history, today]);

  const overlapping = useMemo(() => {
    const department = row.membership?.departmentId;
    return (overlap ?? [])
      .filter(
        (r) =>
          r.membershipId !== row.membershipId &&
          (r.status === "approved" || r.status === "pending"),
      )
      .toSorted((a, b) => {
        const sameA = department && a.membership?.departmentId === department ? 0 : 1;
        const sameB = department && b.membership?.departmentId === department ? 0 : 1;
        return sameA - sameB || personName(a).localeCompare(personName(b));
      });
  }, [overlap, row.membershipId, row.membership?.departmentId]);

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
  const holidayCount = days.filter((d) => d.kind === "holiday").length;
  const weekOffCount = days.filter((d) => d.kind === "week_off").length;
  const decided = row.status === "approved" || row.status === "rejected";
  const pendingForMe = canApprove && row.status === "pending";
  const typeName = row.leaveType?.name ?? "Leave";
  const firstName = row.membership?.firstName || personName(row);
  const department = row.membership?.departmentName;
  const visibleOverlap = showAllOverlap ? overlapping : overlapping.slice(0, OVERLAP_PREVIEW);
  const historyList = historyGroups[historyTab];

  return createPortal(
    <div
      className="guide-overlay is-pinned lt-modal-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !deciding) onClose();
      }}
    >
      <div
        className="guide-modal lt-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="lt-modal-title"
      >
        <header className="lt-modal-head">
          <PersonAvatar
            firstName={row.membership?.firstName ?? personName(row)}
            lastName={row.membership?.lastName ?? undefined}
            avatarUrl={row.membership?.avatarUrl}
            size="lg"
          />
          <div className="lt-modal-title">
            <h2 id="lt-modal-title">{personName(row)}</h2>
            <p>{[personSub(row), department].filter(Boolean).join(" · ") || "Employee"}</p>
          </div>
          <button type="button" className="guide-modal-close" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        <div className="lt-modal-body" ref={bodyRef}>
          <div className="lt-modal-main">
            <section className="lt-card lt-summary">
              <div className="lt-summary-head">
                <span
                  className="lt-summary-type"
                  style={{ ["--lt-type" as string]: colorFor(row.leaveTypeId) }}
                >
                  {typeName}
                </span>
                <span className={`la-status ${statusClass(row.status)}`}>
                  {statusLabel(row.status)}
                </span>
                {isOngoing(row, today) ? <span className="lt-ongoing">On leave today</span> : null}
              </div>
              <h3 className="lt-summary-range">{formatRange(row.startDate, row.endDate)}</h3>
              {halfNote(row) ? <p className="muted lt-summary-half">{halfNote(row)}</p> : null}

              <dl className="lt-facts">
                <div>
                  <dt>From</dt>
                  <dd>
                    {formatWeekday(row.startDate, true)}
                    {halfLabel(row.startHalfDay) ? (
                      <small>{halfLabel(row.startHalfDay)}</small>
                    ) : null}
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
                    {holidayCount || weekOffCount ? (
                      <small>
                        {[
                          holidayCount
                            ? `${holidayCount} ${holidayCount === 1 ? "holiday" : "holidays"}`
                            : null,
                          weekOffCount
                            ? `${weekOffCount} ${weekOffCount === 1 ? "week off" : "week offs"}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" and ")}{" "}
                        not counted
                      </small>
                    ) : null}
                  </dd>
                </div>
                <div>
                  <dt>Applied on</dt>
                  <dd>
                    {formatDay(row.createdAt.slice(0, 10))}
                    <small>{noticeText(row)}</small>
                  </dd>
                </div>
                <div>
                  <dt>Balance when applied</dt>
                  <dd>
                    {formatDays(row.balanceAtSubmit)}
                    <small>
                      {formatNumber(
                        Math.max(0, Number(row.balanceAtSubmit) - Number(row.dayCount)),
                      )}{" "}
                      left after this
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>{row.status === "cancelled" ? "Cancelled by" : "Decided by"}</dt>
                  <dd>
                    {row.status === "cancelled"
                      ? (row.cancelledByName ?? "—")
                      : decided
                        ? (row.approvedByName ?? "—")
                        : "Not decided yet"}
                    {row.status === "cancelled" && row.cancelledAt ? (
                      <small>{formatDateTime(row.cancelledAt)}</small>
                    ) : decided && row.approvedAt ? (
                      <small>{formatDateTime(row.approvedAt)}</small>
                    ) : null}
                  </dd>
                </div>
              </dl>
            </section>

            <section className="lt-card">
              <h3 className="lt-card-title">Reason</h3>
              <p className={`lt-reason${row.reason ? "" : " muted"}`}>
                {row.reason || "No reason given."}
              </p>
              {row.decisionNote ? (
                <p className="lt-decision-note">
                  <strong>{row.status === "rejected" ? "Rejection note" : "Approver note"}:</strong>{" "}
                  {row.decisionNote}
                </p>
              ) : null}
              {row.cancelReason ? (
                <p className="lt-decision-note">
                  <strong>Cancellation reason:</strong> {row.cancelReason}
                </p>
              ) : null}
            </section>

            <section className="lt-card">
              <h3 className="lt-card-title">
                Day by day
                {days.length ? (
                  <span className="lt-count">
                    {days.length} {days.length === 1 ? "day" : "days"}
                  </span>
                ) : null}
              </h3>
              {!loaded ? (
                <p className="muted">Loading…</p>
              ) : (
                <ul className="lt-day-grid">
                  {days.map((day) => (
                    <li key={day.date} className={`is-${day.kind}`}>
                      <span className="lt-day-date">
                        <strong>{Number(day.date.slice(8))}</strong>
                        <span>
                          {fromIso(day.date).toLocaleDateString("en-GB", {
                            weekday: "short",
                            month: "short",
                          })}
                        </span>
                      </span>
                      <span className="lt-day-copy">
                        <strong>{dayLabel(day)}</strong>
                        <span>
                          {dayKindLabel(day)}
                          {day.kind === "leave" ? ` · ${formatDays(day.units)}` : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="lt-card">
              <h3 className="lt-card-title">Timeline</h3>
              <ol className="lt-timeline">
                <li>
                  <strong>Applied for {formatDays(row.dayCount)}</strong>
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

            <section className="lt-card">
              <h3 className="lt-card-title">
                Also away on these dates
                {overlap ? <span className="lt-count">{overlapping.length}</span> : null}
              </h3>
              {!overlap ? (
                <p className="muted">Loading…</p>
              ) : overlapping.length ? (
                <>
                  <ul className="lt-overlap">
                    {visibleOverlap.map((item) => (
                      <li key={item.id}>
                        <button type="button" onClick={() => onSelect(item)}>
                          <PersonAvatar
                            firstName={item.membership?.firstName ?? personName(item)}
                            lastName={item.membership?.lastName ?? undefined}
                            avatarUrl={item.membership?.avatarUrl}
                            size="sm"
                          />
                          <span className="lt-overlap-copy">
                            <strong>{personName(item)}</strong>
                            <span>
                              {item.membership?.departmentName
                                ? `${item.membership.departmentName} · `
                                : ""}
                              {formatRange(item.startDate, item.endDate)}
                            </span>
                          </span>
                          <span className={`la-status ${statusClass(item.status)}`}>
                            {statusLabel(item.status)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {overlapping.length > OVERLAP_PREVIEW ? (
                    <button
                      type="button"
                      className="text-btn lt-more"
                      onClick={() => setShowAllOverlap((v) => !v)}
                    >
                      {showAllOverlap ? "Show fewer" : `Show all ${overlapping.length}`}
                    </button>
                  ) : null}
                </>
              ) : (
                <p className="muted">Nobody else in your scope is away on these dates.</p>
              )}
            </section>
          </div>

          <aside className="lt-modal-side">
            <section className="lt-card">
              <h3 className="lt-card-title">
                {firstName} in {year}
              </h3>
              {!history ? (
                <p className="muted">Loading…</p>
              ) : (
                <dl className="lt-mini-stats">
                  <div>
                    <dt>Days taken</dt>
                    <dd>{formatNumber(yearStats.taken)}</dd>
                  </div>
                  <div>
                    <dt>Requests</dt>
                    <dd>{yearStats.requests}</dd>
                  </div>
                  <div>
                    <dt>Upcoming</dt>
                    <dd>{yearStats.upcoming}</dd>
                  </div>
                  <div>
                    <dt>Pending</dt>
                    <dd>{yearStats.pending}</dd>
                  </div>
                </dl>
              )}
            </section>

            <section className="lt-card">
              <h3 className="lt-card-title">Leave balance</h3>
              {!balances ? (
                <p className="muted">Loading…</p>
              ) : balances.length ? (
                <ul className="lt-balance-list">
                  {balances.map((balance) => {
                    const used = Math.max(0, Number(balance.used ?? 0));
                    const pending = Math.max(0, Number(balance.pending ?? 0));
                    const available = Math.max(0, Number(balance.available ?? balance.balance));
                    const total = used + pending + available || 1;
                    return (
                      <li
                        key={balance.leaveTypeId}
                        className={balance.leaveTypeId === row.leaveTypeId ? "is-current" : ""}
                        style={{ ["--lt-type" as string]: colorFor(balance.leaveTypeId) }}
                      >
                        <div className="lt-balance-row">
                          <span className="lt-type">
                            <i aria-hidden />
                            {balance.leaveTypeName}
                          </span>
                          <span>
                            <strong>{formatNumber(available)}</strong>
                            <span className="muted"> available</span>
                          </span>
                        </div>
                        <div className="lt-balance-bar" aria-hidden>
                          <span style={{ width: `${(used / total) * 100}%` }} />
                          <span
                            className="is-pending"
                            style={{ width: `${(pending / total) * 100}%` }}
                          />
                        </div>
                        <div className="lt-balance-meta">
                          <span>{formatNumber(used)} used</span>
                          {pending ? <span>{formatNumber(pending)} pending</span> : null}
                          {balance.entitlement ? (
                            <span>{formatNumber(balance.entitlement)} a year</span>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted">No leave balances set up for this employee.</p>
              )}
            </section>

            <section className="lt-card lt-history-card">
              <h3 className="lt-card-title">All leave</h3>
              <div className="lt-tabs" role="tablist" aria-label="Leave history">
                {(["all", "upcoming", "past", "pending"] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    role="tab"
                    aria-selected={historyTab === tab}
                    className={historyTab === tab ? "is-active" : ""}
                    onClick={() => setHistoryTab(tab)}
                  >
                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                    {history ? <span>{historyGroups[tab].length}</span> : null}
                  </button>
                ))}
              </div>
              {!history ? (
                <p className="muted">Loading…</p>
              ) : historyList.length ? (
                <ul className="lt-history">
                  {historyList.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className={item.id === row.id ? "is-current" : ""}
                        aria-current={item.id === row.id ? "true" : undefined}
                        onClick={() => item.id !== row.id && onSelect(item)}
                      >
                        <span className="lt-history-main">
                          <span className="lt-type">
                            <i style={{ background: colorFor(item.leaveTypeId) }} aria-hidden />
                            {item.leaveType?.name ?? "Leave"}
                          </span>
                          <small>
                            {formatRange(item.startDate, item.endDate)} ·{" "}
                            {formatDays(item.dayCount)}
                          </small>
                        </span>
                        <span className={`la-status ${statusClass(item.status)}`}>
                          {statusLabel(item.status)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Nothing here.</p>
              )}
              {history && history.length >= HISTORY_LIMIT ? (
                <p className="muted lt-note">Showing the latest {HISTORY_LIMIT} requests.</p>
              ) : null}
            </section>
          </aside>
        </div>

        <footer className="lt-modal-foot">
          {pendingForMe ? (
            <div className="lt-decide">
              <label className="lt-decide-note">
                <span>
                  Note for {firstName} <small>(required to reject)</small>
                </span>
                <textarea
                  ref={noteRef}
                  rows={2}
                  maxLength={500}
                  value={note}
                  placeholder="Optional when approving"
                  aria-invalid={noteError ? true : undefined}
                  onChange={(event) => {
                    setNote(event.target.value);
                    if (noteError) setNoteError("");
                  }}
                />
                {noteError ? <span className="field-error">{noteError}</span> : null}
              </label>
              <div className="lt-decide-actions">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={Boolean(deciding)}
                  onClick={onClose}
                >
                  Close
                </Button>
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
      </div>
    </div>,
    document.body,
  );
}
