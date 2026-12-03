import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ban, Check, ChevronLeft, ChevronRight, Pencil, X } from "lucide-react";
import { api } from "../lib/api";
import { activeMembership, readUser } from "../lib/auth";
import PagedTable from "./PagedTable";
import { useAppSnackbar } from "../lib/app-snackbar";
import { attendanceStatusLabel } from "../lib/regularization";
import {
  addDays,
  formatDay,
  formatDays,
  formatNumber,
  formatWeekday,
  halfNote,
  fromIso,
  monthRange,
  personName,
  personSub,
  shiftMonth,
  statusClass,
  statusLabel,
} from "../lib/leave-tracker";
import type { AttendanceRecord, LeaveBalance, LeaveRequest } from "../lib/types";
import Button from "./Button";
import { PersonAvatar } from "./PersonAvatar";
import RecordLeaveModal from "./RecordLeaveModal";
import TruncatedTextPopover from "./TruncatedTextPopover";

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

type Props = {
  request: LeaveRequest;
  today: string;
  canApprove: boolean;
  canEdit?: boolean;
  canCancel?: boolean;
  canRecord?: boolean;
  focusReject?: boolean;
  colorFor: (leaveTypeId: string) => string;
  onDecided: () => void;
  onClose: () => void;
  onEdit?: (row: LeaveRequest) => void;
  onCancel?: (row: LeaveRequest) => void;
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const STATUS_RANK: Record<string, number> = { approved: 0, pending: 1, rejected: 2, cancelled: 3 };

function EmployeeLeaveCalendar({
  requests,
  current,
  today,
  month,
  picked,
  colorFor,
  onMonth,
  onPick,
}: {
  requests: LeaveRequest[];
  current: LeaveRequest;
  today: string;
  month: string;
  picked: string | null;
  colorFor: (leaveTypeId: string) => string;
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
              style={top ? { ["--lt-type" as string]: colorFor(top.leaveTypeId) } : undefined}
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

const balanceTotal = (balance: LeaveBalance) => {
  const entitlement = Number.parseFloat(balance.entitlement ?? "");
  if (!Number.isNaN(entitlement)) return entitlement;
  const used = Number.parseFloat(balance.used ?? "0");
  const left = Number.parseFloat(balance.balance ?? balance.available ?? "0");
  if (!Number.isNaN(left)) return (Number.isNaN(used) ? 0 : used) + left;
  if (typeof balance.annualAllowance === "number" && !balance.compOff)
    return balance.annualAllowance;
  return 0;
};

const balanceAmount = (value: string | undefined, fallback?: string) => {
  const num = Number.parseFloat(value ?? fallback ?? "");
  return Number.isNaN(num) ? null : num;
};

export default function LeaveRequestModal({
  request,
  today,
  canApprove,
  canEdit = false,
  canCancel = false,
  canRecord = false,
  focusReject = false,
  colorFor,
  onDecided,
  onClose,
  onEdit,
  onCancel,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [detail, setDetail] = useState<LeaveRequest | null>(null);
  const [history, setHistory] = useState<LeaveRequest[] | null>(null);
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [month, setMonth] = useState(request.startDate.slice(0, 7));
  const [picked, setPicked] = useState<string | null>(request.startDate);
  const [attendance, setAttendance] = useState<AttendanceRecord[] | null>(null);
  const [attendanceError, setAttendanceError] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const [note, setNote] = useState("");
  const [noteError, setNoteError] = useState("");
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const noteRef = useRef<HTMLTextAreaElement>(null);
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
      if (event.key === "Escape" && !deciding && !recordOpen) onClose();
      if (event.key === "Tab") keepFocusInside(event, dialogRef.current);
    };
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose, deciding, recordOpen]);

  useEffect(() => {
    setNote("");
    setNoteError("");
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
    let cancelled = false;
    const { from, to } = monthRange(month);
    const params = new URLSearchParams({
      membershipId,
      from,
      to,
      perPage: "100",
    });
    setAttendance(null);
    setAttendanceError(false);
    void api<{ success: true; data: AttendanceRecord[] }>(`/api/org/attendance?${params}`)
      .then((body) => {
        if (!cancelled) setAttendance(body.data);
      })
      .catch(() => {
        if (!cancelled) {
          setAttendance([]);
          setAttendanceError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [membershipId, month, reloadKey]);

  const currentMembershipId = activeMembership(readUser())?.membershipId ?? null;
  const isOwnRequest = Boolean(currentMembershipId && row.membershipId === currentMembershipId);
  const pendingForMe = canApprove && row.status === "pending" && !isOwnRequest;
  const selfDecisionBlocked = canApprove && row.status === "pending" && isOwnRequest;

  useEffect(() => {
    if (focusReject && pendingForMe) noteRef.current?.focus();
  }, [focusReject, pendingForMe, request.id]);

  const dayLeaves = useMemo(() => {
    if (!picked) return [];
    const covers = (item: LeaveRequest) => item.startDate <= picked && item.endDate >= picked;
    const fromHistory = (history ?? []).filter(covers);
    if (covers(row) && !fromHistory.some((item) => item.id === row.id)) {
      return [row, ...fromHistory];
    }
    return fromHistory;
  }, [history, picked, row]);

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

  const firstName = row.membership?.firstName || personName(row);
  const department = row.membership?.departmentName;
  const pickedRecord = picked
    ? (attendance?.find((item) => item.workDate === picked) ?? null)
    : null;

  return createPortal(
    <div
      className="guide-overlay is-pinned lt-modal-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !deciding) onClose();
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
            className="guide-modal-close"
            aria-label="Close"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </header>

        <div className="lt-modal-body" ref={bodyRef}>
          <div className="lt-col">
            <section className="lt-card lt-summary">
              <div className="lt-summary-head">
                <span
                  className="lt-summary-type"
                  style={{ ["--lt-type" as string]: colorFor(row.leaveTypeId) }}
                >
                  {row.leaveType?.name ?? "Leave"}
                </span>
                <span className={`la-status ${statusClass(row.status)}`}>
                  {statusLabel(row.status)}
                </span>
              </div>
              <p className="lt-summary-range">
                {row.startDate === row.endDate
                  ? formatDay(row.startDate)
                  : `${formatDay(row.startDate)} – ${formatDay(row.endDate)}`}
              </p>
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
                <div className="lt-fact-full">
                  <dt>Reason</dt>
                  <dd>
                    <TruncatedTextPopover
                      text={row.reason?.trim() || "No reason given"}
                      singleLine
                      title="Reason for leave"
                      boundsSelector=".lt-modal"
                      placementPreference="vertical"
                    />
                  </dd>
                </div>
                {row.decisionNote ? (
                  <div className="lt-fact-full">
                    <dt>Decision note</dt>
                    <dd>{row.decisionNote}</dd>
                  </div>
                ) : null}
              </dl>
            </section>

            <section className="lt-card lt-balance-card">
              <h3 className="lt-card-title">Leave balance</h3>
              {!balances ? (
                <p className="muted">Loading…</p>
              ) : balances.length ? (
                <PagedTable
                  items={balances}
                  resetKey={balances.length}
                  itemLabel="leave types"
                  className="data-table-wrap"
                >
                  {(rows) => (
                    <table className="data-table lt-balance-table">
                      <thead>
                        <tr>
                          <th>Leave type</th>
                          <th>Total leaves</th>
                          <th>Leaves taken</th>
                          <th>Leaves left</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((balance) => {
                          const unpaid = balance.paid === false && !balance.compOff;
                          const taken = balanceAmount(balance.used);
                          const left = balanceAmount(balance.balance, balance.available);
                          const pending = balanceAmount(balance.pending);
                          return (
                            <tr
                              key={balance.leaveTypeId}
                              className={
                                balance.leaveTypeId === row.leaveTypeId ? "is-current" : ""
                              }
                            >
                              <td>{balance.leaveTypeName}</td>
                              <td>{unpaid ? "—" : formatNumber(balanceTotal(balance))}</td>
                              <td>{unpaid || taken === null ? "—" : formatNumber(taken)}</td>
                              <td>
                                {unpaid || left === null ? (
                                  "—"
                                ) : (
                                  <span
                                    title={
                                      pending && pending > 0
                                        ? `${formatNumber(left - pending)} available after ${formatNumber(pending)} pending`
                                        : undefined
                                    }
                                  >
                                    {formatNumber(left)}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </PagedTable>
              ) : (
                <p className="muted">No leave balances set up for this employee.</p>
              )}
            </section>
          </div>

          <div className="lt-cal-stack">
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
                  colorFor={colorFor}
                  onMonth={setMonth}
                  onPick={setPicked}
                />
              )}
              {history && history.length >= HISTORY_LIMIT ? (
                <p className="muted lt-note">Showing the latest {HISTORY_LIMIT} requests.</p>
              ) : null}
            </section>
            <section className="lt-card lt-day-detail">
              <div className="lt-day-head">
                <h3 className="lt-card-title">
                  {picked ? formatWeekday(picked, true) : "Selected day"}
                </h3>
                {canRecord ? (
                  <Button type="button" disabled={!picked} onClick={() => setRecordOpen(true)}>
                    Record leave
                  </Button>
                ) : null}
              </div>
              {!picked ? (
                <p className="muted">Select a date to see attendance and leave for that day.</p>
              ) : !history ? (
                <p className="muted">Loading…</p>
              ) : (
                <dl>
                  <div>
                    <dt>Attendance</dt>
                    <dd>
                      {attendance === null
                        ? "Loading…"
                        : attendanceError
                          ? "Attendance is not available"
                          : pickedRecord
                            ? attendanceStatusLabel(pickedRecord.status)
                            : "No attendance recorded"}
                    </dd>
                  </div>
                  {dayLeaves.length ? (
                    dayLeaves.map((item) => (
                      <div key={item.id}>
                        <dt>Leave</dt>
                        <dd>
                          <span className={`la-status ${statusClass(item.status)}`}>
                            {statusLabel(item.status)}
                          </span>{" "}
                          {item.leaveType?.name ?? "Leave"}
                          <small>
                            <TruncatedTextPopover
                              text={item.reason?.trim() || "No remark"}
                              singleLine
                              title="Reason for leave"
                              boundsSelector=".lt-modal"
                              placementPreference="vertical"
                            />
                          </small>
                        </dd>
                      </div>
                    ))
                  ) : (
                    <div>
                      <dt>Leave</dt>
                      <dd>Not on leave</dd>
                    </div>
                  )}
                </dl>
              )}
            </section>
          </div>
        </div>

        {pendingForMe ||
        selfDecisionBlocked ||
        (canEdit && row.status === "pending") ||
        (canCancel && (row.status === "pending" || row.status === "approved")) ? (
          <footer className="lt-modal-foot">
            <div className="lt-modal-foot-content">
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
              ) : selfDecisionBlocked ? (
                <p className="muted lt-note" role="status">
                  You cannot approve or reject your own leave request. This request must be reviewed
                  by the Super Admin or another authorized approver.
                </p>
              ) : null}
              {(canEdit && row.status === "pending") ||
              (canCancel && (row.status === "pending" || row.status === "approved")) ? (
                <div className="lt-modal-secondary-actions">
                  {canEdit && row.status === "pending" ? (
                    <Button
                      type="button"
                      onClick={() => {
                        onClose();
                        onEdit?.(row);
                      }}
                    >
                      <Pencil size={15} aria-hidden />
                      Edit request
                    </Button>
                  ) : null}
                  {canCancel && (row.status === "pending" || row.status === "approved") ? (
                    <button
                      type="button"
                      className="btn-danger-outline"
                      onClick={() => {
                        onClose();
                        onCancel?.(row);
                      }}
                    >
                      <Ban size={15} aria-hidden />
                      Cancel leave
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          </footer>
        ) : null}
      </div>
      <RecordLeaveModal
        open={recordOpen}
        initialMembershipId={membershipId}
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
