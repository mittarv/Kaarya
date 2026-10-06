import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError } from "../lib/api";
import { attendanceWorkedMinutes, openAttendanceSegment } from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { readUser } from "../lib/auth";
import { formatWorkDate } from "../lib/regularization";
// Attendance regularization is not in use yet.
// import {
//   attendanceStatusLabel,
//   correctableDayLabel,
//   correctableDays,
//   describeAttendance,
//   proposedInstant,
//   regularizationDateBounds,
//   REGULARIZATION_STATUSES,
//   REGULARIZATION_WINDOW_DAYS,
//   type CorrectableDay,
// } from "../lib/regularization";
// import type { AttendanceRegularization } from "../lib/types";
// import FormModal from "../ui/FormModal";
import type { AttendanceRecord, ShiftType } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";

import OrgMyLeavePage from "./OrgMyLeavePage";

const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "on_leave",
  "weekly_off",
  "holiday",
  "half_day",
] as const;

/** Match API `dateKey` / punch `todayKey` (UTC calendar day). */
const utcDateKey = (value: Date = new Date()) => value.toISOString().slice(0, 10);

const formatTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
};

const formatHours = (record: AttendanceRecord | null, nowMs: number) => {
  const mins = attendanceWorkedMinutes(record, nowMs);
  if (mins === null) return "—";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
};

const statusDot = (status: string) => {
  if (status === "present" || status === "late" || status === "half_day") return "is-present";
  if (status === "on_leave") return "is-leave";
  if (status === "holiday") return "is-holiday";
  if (status === "weekly_off") return "is-off";
  return "";
};

const statusLabel = (status: string) => status.replace(/_/g, " ");

const greetingForHour = (hour: number) => {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};

const upsertRecord = (rows: AttendanceRecord[], next: AttendanceRecord) => {
  const index = rows.findIndex((row) => row.id === next.id || row.workDate === next.workDate);
  if (index < 0) return [next, ...rows];
  const copy = rows.slice();
  copy[index] = { ...rows[index], ...next };
  return copy;
};

export default function OrgMyAttendancePage({
  permissions,
  onOpenLeave,
  isEmployed = true,
  initialPane = "attendance",
}: {
  permissions: string[];
  onOpenLeave?: () => void;
  isEmployed?: boolean;
  initialPane?: "attendance" | "requests";
}) {
  const { showError, showSuccess } = useAppSnackbar();
  // Attendance regularization is not in use yet.
  // const canRequestCorrection = Boolean(isEmployed);
  const canLeave =
    Boolean(isEmployed) ||
    permissions.includes("leave.create") ||
    permissions.includes("leave.view") ||
    permissions.includes("leave.approve");
  const user = readUser();
  const firstName = user?.firstName?.trim() || "there";
  const [pane, setPane] = useState<"attendance" | "requests">(
    initialPane === "requests" && canLeave ? "requests" : "attendance",
  );
  const [loading, setLoading] = useState(true);
  const [calBusy, setCalBusy] = useState(false);
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftType[]>([]);
  const [punchBusy, setPunchBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [calMonth, setCalMonth] = useState(() => {
    const n = new Date();
    return { year: n.getFullYear(), month: n.getMonth() };
  });
  const [filters, setFilters] = useState({
    from: "",
    to: "",
    status: "",
    shiftTypeId: "",
  });
  const [initialDone, setInitialDone] = useState(false);
  const initialDoneRef = useRef(false);
  // Attendance regularization is not in use yet.
  // const [regModal, setRegModal] = useState(false);
  // const [regSaving, setRegSaving] = useState(false);
  // const [regForm, setRegForm] = useState({
  // workDate: "",
  // checkInTime: "",
  // checkOutTime: "",
  // proposedStatus: "",
  // reason: "",
  // });
  // const [myRegs, setMyRegs] = useState<AttendanceRegularization[]>([]);
  // const [regDays, setRegDays] = useState<CorrectableDay[] | null>(null);

  // const loadMyRegs = useCallback(async () => {
  // const body = await api<{ success: true; data: AttendanceRegularization[] }>(
  // "/api/org/attendance/regularizations/me",
  // );
  // setMyRegs(body.data);
  // return body.data;
  // }, []);

  // useEffect(() => {
  // if (!isEmployed) return;
  // void loadMyRegs().catch(() => {
  // /* the card simply shows no history */
  // });
  // }, [isEmployed, loadMyRegs]);

  // const openRegModal = async () => {
  // setRegDays(null);
  // setRegModal(true);
  // try {
  // const { min, max } = regularizationDateBounds();
  // const [windowBody, regs] = await Promise.all([
  // api<{ success: true; data: AttendanceRecord[] }>(
  // `/api/org/attendance/me?${new URLSearchParams({ from: min, to: max, perPage: "100" })}`,
  // ),
  // loadMyRegs(),
  // ]);
  // const days = correctableDays({
  // recordsByDate: new Map(windowBody.data.map((row) => [row.workDate, row])),
  // workingDays: shifts[0]?.workingDays,
  // pendingDates: new Set(
  // regs.filter((r) => r.status === "pending").map((r) => r.record?.workDate ?? ""),
  // ),
  // });
  // setRegDays(days);
  // setRegForm({
  // workDate: days[0]?.date ?? "",
  // checkInTime: "",
  // checkOutTime: "",
  // proposedStatus: "",
  // reason: "",
  // });
  // } catch (err) {
  // setRegDays([]);
  // showError(err instanceof Error ? err.message : "Could not load your recent days.");
  // }
  // };

  const loadMonth = useCallback(async () => {
    const monthStart = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-01`;
    const monthEnd = new Date(Date.UTC(calMonth.year, calMonth.month + 1, 0))
      .toISOString()
      .slice(0, 10);
    const params = new URLSearchParams({
      perPage: "100",
      from: filters.from || monthStart,
      to: filters.to || monthEnd,
    });
    if (filters.status) params.set("status", filters.status);
    if (filters.shiftTypeId) params.set("shiftTypeId", filters.shiftTypeId);

    const mePromise = api<{ success: true; data: AttendanceRecord[] }>(
      `/api/org/attendance/me?${params}`,
    );
    const shiftPromise = api<{ success: true; data: ShiftType[] }>("/api/org/policies/shift-types");

    const [meResult, shiftResult] = await Promise.allSettled([mePromise, shiftPromise]);

    if (meResult.status === "rejected") {
      throw meResult.reason instanceof Error
        ? meResult.reason
        : new Error("Could not load attendance.");
    }
    setRecords(meResult.value.data);

    if (shiftResult.status === "fulfilled") {
      setShifts(shiftResult.value.data.filter((s) => s.status === "active"));
    }
  }, [calMonth.month, calMonth.year, filters]);

  useEffect(() => {
    let cancelled = false;
    const first = !initialDoneRef.current;
    if (first) setLoading(true);
    else setCalBusy(true);

    void loadMonth()
      .catch((err) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Could not load attendance.");
        }
      })
      .finally(() => {
        if (cancelled) return;
        if (first) {
          initialDoneRef.current = true;
          setInitialDone(true);
          setLoading(false);
        } else {
          setCalBusy(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [loadMonth, showError]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const todayKey = utcDateKey(now);
  const todayRecord = records.find((r) => r.workDate === todayKey) ?? null;
  const primaryShift = shifts[0];
  const checkedOut = Boolean(todayRecord?.checkOut);
  const inProgress = Boolean(openAttendanceSegment(todayRecord));
  const monthRecordsByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const row of records) map.set(row.workDate, row);
    return map;
  }, [records]);

  const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
  const firstWeekday = new Date(calMonth.year, calMonth.month, 1).getDay();

  const punch = async (action?: "check_in" | "check_out") => {
    if (!isEmployed) {
      showError("Attendance punch is only available for employed members.");
      return;
    }
    const resolved = action ?? (inProgress ? "check_out" : "check_in");
    setPunchBusy(true);
    try {
      const body = await api<{ success: true; data: AttendanceRecord }>(
        "/api/org/attendance/punch",
        {
          method: "POST",
          body: JSON.stringify({ action: resolved }),
        },
      );
      setRecords((current) => upsertRecord(current, body.data));
      showSuccess(resolved === "check_out" ? "Checked out." : "Checked in.");
      // Keep history/calendar in sync with server.
      await loadMonth().catch(() => {
        /* local punch state already applied */
      });
    } catch (err) {
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : "Could not record punch.";
      showError(message);
    } finally {
      setPunchBusy(false);
    }
  };

  // Attendance regularization is not in use yet.
  // const submitRegularization = async () => {
  // if (!regForm.workDate || !regForm.reason.trim()) {
  // showError("Pick a day and enter a reason.");
  // return;
  // }
  // const proposedCheckIn = proposedInstant(regForm.workDate, regForm.checkInTime);
  // const proposedCheckOut = proposedInstant(regForm.workDate, regForm.checkOutTime);
  // if (!proposedCheckIn && !proposedCheckOut && !regForm.proposedStatus) {
  // showError("Enter a corrected check-in, check-out, or status.");
  // return;
  // }
  // if (proposedCheckIn && proposedCheckOut && proposedCheckOut <= proposedCheckIn) {
  // showError("Check-out must be after check-in.");
  // return;
  // }
  // setRegSaving(true);
  // try {
  // await api("/api/org/attendance/regularizations", {
  // method: "POST",
  // body: JSON.stringify({
  // workDate: regForm.workDate,
  // proposedCheckIn,
  // proposedCheckOut,
  // proposedStatus: regForm.proposedStatus || null,
  // reason: regForm.reason.trim(),
  // }),
  // });
  // showSuccess("Correction request sent for approval.");
  // setRegModal(false);
  // await Promise.all([loadMonth(), loadMyRegs()]);
  // } catch (err) {
  // showError(err instanceof Error ? err.message : "Could not submit regularization.");
  // } finally {
  // setRegSaving(false);
  // }
  // };

  if (loading && !initialDone && pane === "attendance") {
    return <LoadingMark label="Loading attendance" />;
  }

  return (
    <div className="la-page att-page">
      <header className="la-page-head">
        <div>
          <h1>Time & Leave</h1>
          <p className="lede">
            {pane === "requests"
              ? "Submit time off and track your leave requests."
              : "Review your workday and attendance records."}
          </p>
        </div>
        <div className="la-page-head-actions">
          <div className="la-segment" role="tablist" aria-label="Attendance or Leave">
            <button
              type="button"
              className={`la-segment-btn${pane === "attendance" ? " is-active" : ""}`}
              role="tab"
              aria-selected={pane === "attendance"}
              onClick={() => setPane("attendance")}
            >
              Attendance
            </button>
            {canLeave ? (
              <button
                type="button"
                className={`la-segment-btn${pane === "requests" ? " is-active" : ""}`}
                role="tab"
                aria-selected={pane === "requests"}
                onClick={() => {
                  setPane("requests");
                  onOpenLeave?.();
                }}
              >
                Leave
              </button>
            ) : null}
          </div>
        </div>
      </header>

      {pane === "requests" && canLeave ? (
        <OrgMyLeavePage
          permissions={permissions}
          isEmployed={isEmployed}
          embedded
          onOpenAttendance={() => setPane("attendance")}
        />
      ) : null}

      {pane === "attendance" ? (
        <>
          {!isEmployed ? (
            <div className="callout" role="status">
              <strong>Operator account</strong>
              <p>Check-in and check-out are available for employed members only.</p>
            </div>
          ) : null}

          <section className="att-hero">
            <div className="att-hero-main">
              <p className="muted">
                {now.toLocaleDateString(undefined, {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </p>
              <h2>
                {greetingForHour(now.getHours())}, {firstName}
              </h2>
              <div className="att-hero-clock">
                <strong>
                  {now.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                </strong>
                <span
                  className={`la-status ${inProgress ? "is-pending" : checkedOut ? "is-approved" : "is-muted"}`}
                >
                  {inProgress ? "In progress" : checkedOut ? "Checked out" : "Not checked in"}
                </span>
              </div>
              <div className="att-hero-actions">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={punchBusy || !isEmployed || inProgress}
                  onClick={() => void punch("check_in")}
                >
                  {punchBusy && !inProgress ? "Saving…" : "Check In"}
                </Button>
                <Button
                  type="button"
                  disabled={punchBusy || !isEmployed || !inProgress}
                  onClick={() => void punch("check_out")}
                >
                  {punchBusy && inProgress ? "Saving…" : "Check Out"}
                </Button>
              </div>
            </div>
            <div className="att-hero-panel">
              <div>
                <span className="muted">Check-in</span>
                <strong>{formatTime(todayRecord?.checkIn)}</strong>
              </div>
              <div>
                <span className="muted">Check-out</span>
                <strong>{formatTime(todayRecord?.checkOut)}</strong>
              </div>
              <div>
                <span className="muted">Total hours</span>
                <strong>{formatHours(todayRecord, now.getTime())}</strong>
              </div>
              <div>
                <span className="muted">Status</span>
                <strong>
                  <span className="la-source-pill">
                    {todayRecord?.status?.replace(/_/g, " ") ?? "Not recorded"}
                  </span>
                </strong>
              </div>
            </div>
          </section>

          <section className="att-glance">
            <h2 className="la-section-title">Today at a glance</h2>
            <div className="att-glance-grid">
              <article className="card card-compact">
                <span className="muted">First check-in</span>
                <strong>{formatTime(todayRecord?.checkIn)}</strong>
              </article>
              <article className="card card-compact">
                <span className="muted">Latest check-out</span>
                <strong>{formatTime(todayRecord?.checkOut)}</strong>
              </article>
              <article className="card card-compact">
                <span className="muted">Total hours worked</span>
                <strong>{formatHours(todayRecord, now.getTime())}</strong>
              </article>
              <article className="card card-compact">
                <span className="muted">Sessions today</span>
                <strong>{todayRecord?.segments?.length ?? (todayRecord?.checkIn ? 1 : 0)}</strong>
              </article>
            </div>

            {todayRecord && (todayRecord.segments?.length || todayRecord.checkIn) ? (
              <div className="att-sessions-card card card-compact" style={{ marginTop: "0.85rem" }}>
                <div className="section-head" style={{ marginBottom: "0.5rem" }}>
                  <div className="section-head-copy">
                    <h3 style={{ fontSize: "1rem", fontWeight: 600 }}>
                      Today&apos;s Punch History &amp; Intervals
                    </h3>
                    <p className="muted" style={{ fontSize: "0.8125rem", margin: 0 }}>
                      All check-in and check-out switches recorded for today.
                    </p>
                  </div>
                </div>
                <div className="data-table-wrap">
                  <table className="data-table" style={{ fontSize: "0.875rem" }}>
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Check In</th>
                        <th>Check Out</th>
                        <th>Session Duration</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {todayRecord.segments && todayRecord.segments.length > 0 ? (
                        todayRecord.segments.map((seg, idx) => {
                          const start = new Date(seg.checkIn).getTime();
                          const end = seg.checkOut
                            ? new Date(seg.checkOut).getTime()
                            : now.getTime();
                          const diffMins = Math.max(0, Math.floor((end - start) / 60000));
                          const hrs = Math.floor(diffMins / 60);
                          const mins = diffMins % 60;
                          const durText = `${hrs}h ${mins}m`;
                          const isOpen = !seg.checkOut;

                          return (
                            <tr key={seg.id || idx}>
                              <td>{idx + 1}</td>
                              <td className="is-strong">{formatTime(seg.checkIn)}</td>
                              <td>{seg.checkOut ? formatTime(seg.checkOut) : "—"}</td>
                              <td>{durText}</td>
                              <td>
                                <span
                                  className={`la-status ${isOpen ? "is-pending" : "is-approved"}`}
                                >
                                  {isOpen ? "Active now" : "Completed"}
                                </span>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td>1</td>
                          <td className="is-strong">{formatTime(todayRecord.checkIn)}</td>
                          <td>{todayRecord.checkOut ? formatTime(todayRecord.checkOut) : "—"}</td>
                          <td>{formatHours(todayRecord, now.getTime())}</td>
                          <td>
                            <span
                              className={`la-status ${inProgress ? "is-pending" : "is-approved"}`}
                            >
                              {inProgress ? "Active now" : "Completed"}
                            </span>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </section>

          <div className="att-mid-grid">
            <section className="card card-compact">
              <div className="section-head">
                <div className="section-head-copy">
                  <h2>Attendance calendar</h2>
                </div>
              </div>
              <div className={`att-cal-wrap${calBusy ? " is-busy" : ""}`}>
                <div className="la-mini-cal-head">
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() =>
                      setCalMonth((c) => {
                        const d = new Date(c.year, c.month - 1, 1);
                        return { year: d.getFullYear(), month: d.getMonth() };
                      })
                    }
                  >
                    ‹
                  </button>
                  <strong>
                    {new Date(calMonth.year, calMonth.month, 1).toLocaleString(undefined, {
                      month: "long",
                      year: "numeric",
                    })}
                  </strong>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() =>
                      setCalMonth((c) => {
                        const d = new Date(c.year, c.month + 1, 1);
                        return { year: d.getFullYear(), month: d.getMonth() };
                      })
                    }
                  >
                    ›
                  </button>
                </div>
                <div className="att-cal-grid">
                  {["S", "M", "T", "W", "T", "F", "S"].map((d) => (
                    <span key={d} className="la-mini-cal-dow">
                      {d}
                    </span>
                  ))}
                  {Array.from({ length: firstWeekday }).map((_, i) => (
                    <span key={`pad-${i}`} />
                  ))}
                  {Array.from({ length: daysInMonth }).map((_, i) => {
                    const day = i + 1;
                    const iso = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                    const rec = monthRecordsByDate.get(iso);
                    const isToday = iso === todayKey;
                    return (
                      <span
                        key={iso}
                        className={`att-cal-day ${rec ? statusDot(rec.status) : ""}${isToday ? " is-today" : ""}`}
                      >
                        {day}
                      </span>
                    );
                  })}
                </div>
              </div>
              <ul className="att-cal-legend">
                <li>
                  <span className="dot is-present" /> Present
                </li>
                <li>
                  <span className="dot is-leave" /> Leave
                </li>
                <li>
                  <span className="dot is-holiday" /> Holiday
                </li>
                <li>
                  <span className="dot is-off" /> Weekly off
                </li>
              </ul>
            </section>

            {primaryShift ? (
              <section className="card card-compact">
                <div className="section-head">
                  <div className="section-head-copy">
                    <h2>Shifts</h2>
                  </div>
                </div>
                <div className="att-shift-box">
                  <strong>{primaryShift.name}</strong>
                  <p>
                    {primaryShift.startTime} – {primaryShift.endTime}
                  </p>
                  <p className="muted">
                    Break · {primaryShift.breakMinutes} minutes · Code {primaryShift.code}
                  </p>
                </div>
              </section>
            ) : null}
          </div>

          <section className="card card-compact">
            <div className="section-head">
              <div className="section-head-copy">
                <h2>Attendance history</h2>
                <p className="muted" style={{ fontSize: "0.85rem", marginTop: "0.2rem" }}>
                  Daily attendance status (Present, Late, Half-day) is determined by your daily
                  check-in and check-out punches.
                </p>
              </div>
            </div>
            <div className="la-filter-row">
              <input
                type="date"
                value={filters.from}
                onChange={(e) => setFilters((c) => ({ ...c, from: e.target.value }))}
                aria-label="From"
              />
              <input
                type="date"
                value={filters.to}
                onChange={(e) => setFilters((c) => ({ ...c, to: e.target.value }))}
                aria-label="To"
              />
              <select
                value={filters.status}
                onChange={(e) => setFilters((c) => ({ ...c, status: e.target.value }))}
                aria-label="Status"
              >
                <option value="">All statuses</option>
                {ATTENDANCE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <select
                value={filters.shiftTypeId}
                onChange={(e) => setFilters((c) => ({ ...c, shiftTypeId: e.target.value }))}
                aria-label="Shift"
              >
                <option value="">All shifts</option>
                {shifts.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {records.length ? (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Day status</th>
                      <th>Check-in</th>
                      <th>Check-out</th>
                      <th>Total hours</th>
                      <th>Shift</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((row) => (
                      <tr key={row.id}>
                        <td>{formatWorkDate(row.workDate)}</td>
                        <td>
                          <span className="status-pill">{statusLabel(row.status)}</span>
                        </td>
                        <td className="muted">{formatTime(row.checkIn)}</td>
                        <td className="muted">{formatTime(row.checkOut)}</td>
                        <td>{formatHours(row, now.getTime())}</td>
                        <td>{row.shiftType?.code ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="la-empty-panel">
                <h3>No attendance records yet</h3>
                <p>
                  Your check-in and check-out history for this period will show here after you punch
                  for the day using the Check-In button above.
                </p>
              </div>
            )}
          </section>

          {/* Attendance regularization is not in use yet.
          <section className="card card-compact att-reg-card">
            <div className="section-head">
              <div className="section-head-copy">
                <h2>
                  Attendance regularization
                  {myRegs.some((r) => r.status === "pending") ? (
                    <span className="la-status-pill is-pending att-reg-count">
                      {myRegs.filter((r) => r.status === "pending").length} pending
                    </span>
                  ) : null}
                </h2>
                <p className="muted">
                  Missed a punch or checked in at the wrong time? Request a correction for any
                  working day in the last {REGULARIZATION_WINDOW_DAYS} days. Your manager or HR
                  approves it.
                </p>
              </div>
              {canRequestCorrection ? (
                <div className="section-head-actions">
                  <Button type="button" onClick={() => void openRegModal()}>
                    Request correction
                  </Button>
                </div>
              ) : null}
            </div>
            {myRegs.length ? (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Recorded</th>
                      <th>Requested</th>
                      <th>Reason</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {myRegs.map((row) => (
                      <tr key={row.id}>
                        <td className="is-strong">{formatWorkDate(row.record?.workDate)}</td>
                        <td className="muted">
                          {describeAttendance({
                            status: row.record?.status,
                            checkIn: row.record?.checkIn,
                            checkOut: row.record?.checkOut,
                          })}
                        </td>
                        <td>
                          {describeAttendance({
                            status: row.proposedStatus,
                            checkIn: row.proposedCheckIn,
                            checkOut: row.proposedCheckOut,
                          })}
                        </td>
                        <td className="muted">{row.reason}</td>
                        <td>
                          <span className={`la-status-pill is-${row.status}`}>
                            {row.status === "pending"
                              ? "Pending approval"
                              : attendanceStatusLabel(row.status)}
                          </span>
                          {row.status === "rejected" && row.decisionNote ? (
                            <span className="att-reg-note">{row.decisionNote}</span>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : canRequestCorrection ? (
              <p className="muted">You have not requested any corrections yet.</p>
            ) : (
              <p className="muted">
                Contact your manager or HR administrator to request an attendance correction.
              </p>
            )}
          </section>
          */}

          {/* Attendance regularization is not in use yet.
          <FormModal
            open={regModal}
            title="Request attendance correction"
            description={`Pick a working day from the last ${REGULARIZATION_WINDOW_DAYS} days. Your manager or HR approves the change.`}
            onClose={() => !regSaving && setRegModal(false)}
            onSubmit={() => void submitRegularization()}
            busy={regSaving}
            submitLabel="Submit"
          >
            <label>
              Attendance day
              <select
                value={regForm.workDate}
                onChange={(e) => setRegForm((c) => ({ ...c, workDate: e.target.value }))}
                disabled={!regDays?.length}
                required
              >
                {regDays === null ? <option value="">Loading your recent days…</option> : null}
                {regDays?.length === 0 ? <option value="">No days to correct</option> : null}
                {regDays?.map((day) => (
                  <option key={day.date} value={day.date}>
                    {correctableDayLabel(day)}
                  </option>
                ))}
              </select>
              <span className="field-help">
                Holidays, weekly offs, approved leave and days already waiting for approval are not
                listed.
              </span>
            </label>
            <div className="grid-2">
              <label>
                Corrected check-in
                <input
                  type="time"
                  value={regForm.checkInTime}
                  onChange={(e) => setRegForm((c) => ({ ...c, checkInTime: e.target.value }))}
                />
              </label>
              <label>
                Corrected check-out
                <input
                  type="time"
                  value={regForm.checkOutTime}
                  onChange={(e) => setRegForm((c) => ({ ...c, checkOutTime: e.target.value }))}
                />
              </label>
            </div>
            <label>
              Proposed status
              <select
                value={regForm.proposedStatus}
                onChange={(e) => setRegForm((c) => ({ ...c, proposedStatus: e.target.value }))}
              >
                <option value="">Keep current</option>
                {REGULARIZATION_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {attendanceStatusLabel(s)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Reason
              <textarea
                rows={3}
                value={regForm.reason}
                onChange={(e) => setRegForm((c) => ({ ...c, reason: e.target.value }))}
                required
              />
            </label>
          </FormModal>
          */}
        </>
      ) : null}
    </div>
  );
}
