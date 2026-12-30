import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  addDays,
  canShowLeaveDecisionActions,
  formatDay,
  formatDays,
  fromIso,
  halfNote,
  leaveToCancelOn,
  monthRange,
  personName,
  personSub,
  shiftMonth,
  statusClass,
  statusLabel,
  toIso,
} from "../lib/leave-tracker";
import type { LeaveRequest } from "../lib/types";
import Button from "./Button";
import { useModalLayer } from "./modal-layer";
import FromEntityTag from "./FromEntityTag";
import { PersonAvatar } from "./PersonAvatar";
import RecordLeaveModal from "./RecordLeaveModal";

const HISTORY_LIMIT = 100;

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const keepFocusInside = (event: KeyboardEvent, container: HTMLElement | null) => {
  if (!container) return;
  const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0,
  );
  const first = items[0];
  const last = items[items.length - 1];
  if (!first || !last) {
    event.preventDefault();
    return;
  }
  const active = document.activeElement;
  const outside = !container.contains(active);
  if (event.shiftKey && (active === first || outside)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || outside)) {
    event.preventDefault();
    first.focus();
  }
};

type LeaveDecisionDialogProps = {
  open: boolean;
  title: string;
  confirmLabel: string;
  closeLabel?: string;
  confirmTone?: "primary" | "danger";
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  children: ReactNode;
};

/** Compact confirmation/decision dialog shared by leave Approve and Reject flows. */
export function LeaveDecisionDialog({
  open,
  title,
  confirmLabel,
  closeLabel = "Cancel",
  confirmTone = "primary",
  busy = false,
  onClose,
  onConfirm,
  children,
}: LeaveDecisionDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  onCloseRef.current = onClose;
  busyRef.current = busy;
  const isTopLayer = useModalLayer(open);

  useEffect(() => {
    if (!open) return;
    const dialog = dialogRef.current;
    const focusTarget =
      dialog?.querySelector<HTMLElement>(
        "textarea:not([disabled]), input:not([disabled]), button:not([disabled]):not(.lt-decision-close)",
      ) ?? dialog;
    focusTarget?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopLayer()) return;
      if (event.key === "Escape" && !busyRef.current) {
        onCloseRef.current();
      } else if (event.key === "Tab") {
        keepFocusInside(event, dialogRef.current);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, isTopLayer]);

  if (!open) return null;

  return createPortal(
    <div
      className="guide-overlay confirm-dialog-overlay lt-decision-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`guide-modal lt-decision-dialog${confirmTone === "danger" ? " is-reject" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="lt-decision-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="lt-decision-head">
          <h2 id="lt-decision-title">{title}</h2>
          <button
            type="button"
            className="lt-decision-close"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} aria-hidden />
          </button>
        </div>
        <div className="lt-decision-body">{children}</div>
        <div className="lt-decision-actions">
          <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
            {closeLabel}
          </Button>
          <Button
            type="button"
            className={confirmTone === "danger" ? "btn-danger" : undefined}
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function ReasonField({
  label,
  placeholder,
  value,
  error,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  error: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="lt-reject-reason-field">
      <span>
        {label}{" "}
        <span className="req" aria-hidden="true">
          *
        </span>
      </span>
      <textarea
        rows={5}
        maxLength={500}
        value={value}
        placeholder={placeholder}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <span className="field-error">{error}</span> : null}
    </label>
  );
}

type Props = {
  request: LeaveRequest;
  mode: "view" | "review";
  today: string;
  canApprove: boolean;
  canRecord?: boolean;
  confirmingApproval?: boolean;
  colorFor: (leaveTypeId: string) => string;
  onApprove: () => void;
  onDecided: () => void;
  onClose: () => void;
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STATUS_RANK: Record<string, number> = { approved: 0, pending: 1, rejected: 2, cancelled: 3 };

function EmployeeLeaveCalendar({
  requests,
  current,
  today,
  month,
  picked,
  onMonth,
  onPick,
}: {
  requests: LeaveRequest[];
  current: LeaveRequest;
  today: string;
  month: string;
  picked: string | null;
  onMonth: (month: string) => void;
  onPick: (day: string) => void;
}) {
  const { from, to } = monthRange(month);
  const byDate = useMemo(() => {
    const map = new Map<string, LeaveRequest[]>();
    for (const item of requests) {
      if (item.endDate < from || item.startDate > to) continue;
      const start = item.startDate > from ? item.startDate : from;
      const end = item.endDate < to ? item.endDate : to;
      for (let d = start; d <= end; d = addDays(d, 1)) {
        map.set(d, [...(map.get(d) ?? []), item]);
      }
    }
    for (const [key, list] of map) {
      map.set(
        key,
        list.toSorted((a, b) => (STATUS_RANK[a.status] ?? 9) - (STATUS_RANK[b.status] ?? 9)),
      );
    }
    return map;
  }, [requests, from, to]);

  const cells = useMemo(() => {
    const lead = (fromIso(from).getDay() + 6) % 7;
    const list: Array<string | null> = Array.from({ length: lead }, () => null);
    for (let d = from; d <= to; d = addDays(d, 1)) list.push(d);
    while (list.length % 7) list.push(null);
    return list;
  }, [from, to]);

  const leaveDays = useMemo(() => {
    let total = 0;
    for (const list of byDate.values()) {
      if (list.some((r) => r.status === "approved")) total += 1;
    }
    return total;
  }, [byDate]);

  const monthLabel = fromIso(`${month}-01`).toLocaleDateString("en-GB", {
    month: "long",
    year: "numeric",
  });

  return (
    <div className="lt-ecal">
      <div className="lt-ecal-nav">
        <button
          type="button"
          aria-label="Previous month"
          onClick={() => onMonth(shiftMonth(month, -1))}
        >
          <ChevronLeft size={16} aria-hidden />
        </button>
        <span>
          <strong>{monthLabel}</strong>
          <small>
            {leaveDays} {leaveDays === 1 ? "day" : "days"} on leave
          </small>
        </span>
        <button type="button" aria-label="Next month" onClick={() => onMonth(shiftMonth(month, 1))}>
          <ChevronRight size={16} aria-hidden />
        </button>
      </div>

      <div className="lt-ecal-grid" role="grid" aria-label={`Leave in ${monthLabel}`}>
        {WEEKDAYS.map((day) => (
          <span key={day} className="lt-ecal-head" role="columnheader">
            {day.slice(0, 2)}
          </span>
        ))}
        {cells.map((day, index) => {
          if (!day) return <span key={`blank-${index}`} className="lt-ecal-blank" />;
          const items = byDate.get(day) ?? [];
          const top = items[0];
          const active = top && (top.status === "approved" || top.status === "pending");
          const dow = fromIso(day).getDay();
          const half =
            top &&
            ((day === top.startDate && top.startHalfDay) ||
              (day === top.endDate && top.endHalfDay));
          const classes = [
            "lt-ecal-day",
            dow === 0 || dow === 6 ? "is-weekend" : "",
            day === today ? "is-today" : "",
            day === picked ? "is-picked" : "",
            top ? (active ? `has-leave is-${top.status}` : "has-closed") : "",
            half ? "is-half" : "",
            items.some((r) => r.id === current.id) ? "is-current" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={day}
              type="button"
              role="gridcell"
              className={classes}
              aria-pressed={day === picked}
              aria-label={`${formatDay(day)}${top ? `, ${top.leaveType?.name ?? "leave"} ${top.status}` : ""}`}
              onClick={() => onPick(day)}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>

      <div className="lt-ecal-legend">
        <span>
          <i className="is-approved" /> Approved
        </span>
        <span>
          <i className="is-pending" /> Pending
        </span>
        <span>
          <i className="is-closed" /> Rejected or cancelled
        </span>
      </div>
    </div>
  );
}

export default function LeaveRequestModal({
  request,
  mode,
  today,
  canApprove,
  canRecord = false,
  confirmingApproval = false,
  onApprove,
  onDecided,
  onClose,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [detail, setDetail] = useState<LeaveRequest | null>(null);
  const [history, setHistory] = useState<LeaveRequest[] | null>(null);
  const [month, setMonth] = useState(request.startDate.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(request.startDate);
  const [recordOpen, setRecordOpen] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [deciding, setDeciding] = useState<"reject" | "cancel" | null>(null);
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [cancelling, setCancelling] = useState<{ leave: LeaveRequest; day: string } | null>(null);
  const dialogOpen = rejectModalOpen || Boolean(cancelling);
  const [reloadKey, setReloadKey] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  const row = detail && detail.id === request.id ? detail : request;
  const membershipId = request.membershipId;

  useEffect(() => {
    setMonth(request.startDate.slice(0, 7));
    setPicked(request.startDate);
    setRecordOpen(false);
  }, [request.id, request.startDate]);

  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    return () => {
      if (opener?.isConnected) opener.focus();
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (dialogOpen || confirmingApproval || recordOpen) return;
      if (event.key === "Escape" && !deciding) onClose();
      if (event.key === "Tab") keepFocusInside(event, dialogRef.current);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose, deciding, recordOpen, dialogOpen, confirmingApproval]);

  useEffect(() => {
    setNote("");
    setNoteError("");
    setRejectModalOpen(false);
    setCancelling(null);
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
    const id = encodeURIComponent(membershipId);
    void api<{ success: true; data: LeaveRequest[] }>(
      `/api/org/leave/requests?membershipId=${id}&limit=${HISTORY_LIMIT}`,
    )
      .then((historyBody) => {
        if (!cancelled) setHistory(historyBody.data);
      })
      .catch(() => {
        if (!cancelled) setHistory((current) => current ?? []);
      });
    return () => {
      cancelled = true;
    };
  }, [membershipId, reloadKey]);

  const canDecide = canShowLeaveDecisionActions({ mode, canApprove, status: row.status });

  const decideReject = async () => {
    const trimmed = note.trim();
    if (!trimmed) {
      setNoteError("Reason for rejection is required.");
      return;
    }
    setDeciding("reject");
    setNoteError("");
    try {
      await api(`/api/org/leave/requests/${row.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ decisionNote: trimmed }),
      });
      showSuccess("Leave rejected.");
      setNote("");
      setRejectModalOpen(false);
      onDecided();
      onClose();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not reject this request.");
    } finally {
      setDeciding(null);
    }
  };

  const changeNote = (value: string) => {
    setNote(value);
    setNoteError("");
  };

  const cancelable = leaveToCancelOn(history ?? [], picked, row.id);
  const cancelsHalfDay =
    cancelling &&
    ((cancelling.day === cancelling.leave.startDate && cancelling.leave.startHalfDay) ||
      (cancelling.day === cancelling.leave.endDate && cancelling.leave.endHalfDay));

  const cancelDay = async () => {
    if (!cancelling) return;
    const cancelReason = note.trim();
    if (!cancelReason) {
      setNoteError("Reason for cancelling is required.");
      return;
    }
    setDeciding("cancel");
    try {
      await api(`/api/org/leave/requests/${cancelling.leave.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ date: cancelling.day, cancelReason }),
      });
      showSuccess(`Leave on ${formatDay(cancelling.day)} cancelled.`);
      setCancelling(null);
      onDecided();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel this leave.");
    } finally {
      setDeciding(null);
    }
  };

  const department = row.membership?.departmentName;
  const submittedOn = formatDay(toIso(new Date(row.createdAt)));
  const dateRangeText =
    row.startDate === row.endDate
      ? formatDay(row.startDate)
      : `${formatDay(row.startDate)} – ${formatDay(row.endDate)}`;

  return createPortal(
    <div
      className="guide-overlay is-pinned lt-modal-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !deciding && !dialogOpen && !recordOpen)
          onClose();
      }}
    >
      <div
        ref={dialogRef}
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
          <button
            ref={closeRef}
            type="button"
            className="guide-modal-close lt-modal-close-box"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={18} aria-hidden />
          </button>
        </header>

        <div className="lt-modal-body" ref={bodyRef}>
          <section className="lt-card lt-summary">
            <p className="lt-summary-range">{dateRangeText}</p>
            {halfNote(row) ? <p className="lt-summary-half">{halfNote(row)}</p> : null}
            <dl className="lt-facts">
              <div>
                <dt>Duration</dt>
                <dd>{formatDays(row.dayCount)}</dd>
              </div>
              <div>
                <dt>Balance at submit</dt>
                <dd>{formatDays(row.balanceAtSubmit)}</dd>
              </div>
              <div className="lt-fact-full lt-reason-box">
                <dt>Reason</dt>
                <dd>{row.reason?.trim() || "No reason given"}</dd>
              </div>
            </dl>
            <dl className="lt-meta-list">
              <div>
                <dt>Leave type</dt>
                <span className="lt-meta-sep" aria-hidden>
                  -
                </span>
                <dd>
                  {row.leaveType?.name ?? "Leave"} <FromEntityTag name={row.fromEntity} />
                </dd>
              </div>
              <div>
                <dt>Submitted on</dt>
                <span className="lt-meta-sep" aria-hidden>
                  -
                </span>
                <dd>{submittedOn}</dd>
              </div>
              <div>
                <dt>Status</dt>
                <span className="lt-meta-sep" aria-hidden>
                  -
                </span>
                <dd>
                  <span className={`la-status ${statusClass(row.status)}`}>
                    {statusLabel(row.status)}
                  </span>
                </dd>
              </div>
            </dl>
          </section>

          <section className="lt-card lt-calendar-card">
            <h3 className="lt-card-title is-large">Leave Calendar</h3>
            {!history ? (
              <p className="muted">Loading…</p>
            ) : (
              <EmployeeLeaveCalendar
                requests={history}
                current={row}
                today={today}
                month={month}
                picked={picked}
                onMonth={setMonth}
                onPick={setPicked}
              />
            )}
            {history && history.length >= HISTORY_LIMIT ? (
              <p className="muted lt-note">Showing the latest {HISTORY_LIMIT} requests.</p>
            ) : null}
            {canRecord || cancelable ? (
              <div className="lt-calendar-actions">
                {cancelable && picked ? (
                  <Button
                    type="button"
                    className="btn-danger"
                    onClick={() => {
                      changeNote("");
                      setCancelling({ leave: cancelable, day: picked });
                    }}
                  >
                    Cancel leave
                  </Button>
                ) : null}
                {canRecord ? (
                  <Button type="button" onClick={() => setRecordOpen(true)}>
                    Record leave
                  </Button>
                ) : null}
              </div>
            ) : null}
          </section>
        </div>

        {canDecide ? (
          <footer className="lt-modal-foot">
            <div className="lt-modal-foot-content">
              <div className="lt-decide-actions">
                <button
                  type="button"
                  className="lt-review-btn is-reject"
                  disabled={Boolean(deciding)}
                  onClick={() => {
                    setNote("");
                    setNoteError("");
                    setRejectModalOpen(true);
                  }}
                >
                  Reject
                </button>
                <button
                  type="button"
                  className="lt-review-btn is-approve"
                  disabled={Boolean(deciding)}
                  onClick={onApprove}
                >
                  Approve
                </button>
              </div>
            </div>
          </footer>
        ) : null}
      </div>

      <LeaveDecisionDialog
        open={rejectModalOpen}
        title="Reject Leave Request"
        confirmLabel={deciding === "reject" ? "Rejecting…" : "Reject"}
        confirmTone="danger"
        busy={deciding === "reject"}
        onClose={() => !deciding && setRejectModalOpen(false)}
        onConfirm={() => void decideReject()}
      >
        <p className="lt-reject-confirm-copy">
          Are you sure you want to reject this Leave Request?
        </p>
        <ReasonField
          label="Reason for rejection"
          placeholder="Enter the reason for rejecting this request..."
          value={note}
          error={noteError}
          onChange={changeNote}
        />
      </LeaveDecisionDialog>

      <LeaveDecisionDialog
        open={Boolean(cancelling)}
        title={cancelling ? `Cancel leave on ${formatDay(cancelling.day)}?` : ""}
        confirmLabel={deciding === "cancel" ? "Cancelling…" : "Cancel leave"}
        closeLabel="Keep leave"
        confirmTone="danger"
        busy={deciding === "cancel"}
        onClose={() => setCancelling(null)}
        onConfirm={() => void cancelDay()}
      >
        <p className="lt-reject-confirm-copy">
          {cancelsHalfDay ? "Half a day" : "1 day"} of{" "}
          {cancelling?.leave.leaveType?.name ?? "leave"} goes back to {personName(row)}.
          {cancelling && cancelling.leave.startDate !== cancelling.leave.endDate
            ? " The other days of this leave stay approved."
            : ""}
        </p>
        <ReasonField
          label="Reason for cancelling"
          placeholder="Enter the reason for cancelling this leave..."
          value={note}
          error={noteError}
          onChange={changeNote}
        />
      </LeaveDecisionDialog>

      <RecordLeaveModal
        open={recordOpen}
        initialMembershipId={membershipId}
        initialEmployee={{
          membershipId,
          label: row.membership?.employeeNumber
            ? `${personName(row)} (${row.membership.employeeNumber})`
            : personName(row),
        }}
        initialDate={picked ?? undefined}
        onClose={() => setRecordOpen(false)}
        onRecorded={() => {
          setReloadKey((key) => key + 1);
          onDecided();
        }}
      />
    </div>,
    document.body,
  );
}
