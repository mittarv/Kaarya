import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Clock, Calendar, LogIn, LogOut, ArrowUpRight, Laptop } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { attendanceWorkedMinutes, openAttendanceSegment } from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { readUser } from "../lib/auth";
import { formatWorkDate } from "../lib/regularization";
import type { AttendanceRecord, ShiftType } from "../lib/types";
import LoadingMark from "../ui/LoadingMark";
import MyCompOffPanel from "./MyCompOffPanel";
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
  return new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
};

const formatHours = (record: AttendanceRecord | null, nowMs: number) => {
  const mins = attendanceWorkedMinutes(record, nowMs);
  if (mins === null) return "—";
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${m}m`;
};

const statusLabel = (status: string) => {
  if (status === "absent") return "";
  if (status === "on_leave" || status === "leave") return "Leave";
  if (status === "weekly_off") return "Weekly off";
  const clean = status.replace(/_/g, " ");
  return clean.charAt(0).toUpperCase() + clean.slice(1);
};

const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const monthBounds = (year: number, month: number) => {
  const last = new Date(year, month + 1, 0).getDate();
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    from: `${year}-${pad(month + 1)}-01`,
    to: `${year}-${pad(month + 1)}-${pad(last)}`,
  };
};

type AssignedShift = {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
};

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
  initialPane?: "attendance" | "requests" | "comp-off";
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
  const canCompOff = Boolean(isEmployed);
  const [pane, setPane] = useState<"attendance" | "requests" | "comp-off">(
    initialPane === "requests" && canLeave
      ? "requests"
      : initialPane === "comp-off" && canCompOff
        ? "comp-off"
        : "attendance",
  );
  const [loading, setLoading] = useState(true);
  const [calBusy, setCalBusy] = useState(false);
  const [calendarRecords, setCalendarRecords] = useState<AttendanceRecord[]>([]);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [historyRecords, setHistoryRecords] = useState<AttendanceRecord[]>([]);
  const [shifts, setShifts] = useState<ShiftType[]>([]);
  const [assignedShift, setAssignedShift] = useState<AssignedShift | null>(null);
  const [punchBusy, setPunchBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [calMonth, setCalMonth] = useState(() => {
    const n = new Date();
    return { year: n.getFullYear(), month: n.getMonth() };
  });
  const [filters, setFilters] = useState<{
    from: string;
    to: string;
    status: string;
    shiftTypeId: string;
  }>({
    from: "",
    to: "",
    status: "",
    shiftTypeId: "",
  });
  const [initialDone, setInitialDone] = useState(false);
  const initialDoneRef = useRef(false);
  const bootedRef = useRef({ calendar: false, today: false, history: false, shift: false });

  // Attendance regularization is not in use yet.
  // const [regModal, setRegModal] = useState(false);
  // const [regSaving, setRegSaving] = useState(false);
  // const [regForm, setRegForm] = useState({
  //   workDate: "",
  //   checkInTime: "09:00",
  //   checkOutTime: "18:00",
  //   proposedStatus: "",
  //   reason: "",
  // });
  // const [myRegs, setMyRegs] = useState<AttendanceRegularization[]>([]);
  // const [regDays, setRegDays] = useState<CorrectableDay[] | null>(null);

  // const loadMyRegs = useCallback(async () => {
  //   const body = await api<{ success: true; data: AttendanceRegularization[] }>(
  //     "/api/org/attendance/regularizations/me",
  //   );
  //   setMyRegs(body.data);
  //   return body.data;
  // }, []);

  // useEffect(() => {
  //   if (!isEmployed) return;
  //   void loadMyRegs().catch(() => {});
  // }, [isEmployed, loadMyRegs]);

  // const openRegModal = async () => {
  //   setRegDays(null);
  //   setRegModal(true);
  //   try {
  //     const { min, max } = regularizationDateBounds();
  //     const [windowBody, regs] = await Promise.all([
  //       api<{ success: true; data: AttendanceRecord[] }>(
  //         `/api/org/attendance/me?${new URLSearchParams({ from: min, to: max, perPage: "100" })}`,
  //       ),
  //       loadMyRegs(),
  //     ]);
  //     const days = correctableDays({
  //       recordsByDate: new Map(windowBody.data.map((row) => [row.workDate, row])),
  //       workingDays: shifts[0]?.workingDays,
  //       pendingDates: new Set(
  //         regs.filter((r) => r.status === "pending").map((r) => r.record?.workDate ?? ""),
  //       ),
  //     });
  //     setRegDays(days);
  //   } catch (err) {
  //     setRegDays([]);
  //     showError(err instanceof Error ? err.message : "Could not load your recent days.");
  //   }
  // };

  const loadCalendar = useCallback(async () => {
    const { from, to } = monthBounds(calMonth.year, calMonth.month);
    const params = new URLSearchParams({ perPage: "100", from, to });
    const body = await api<{ success: true; data: AttendanceRecord[] }>(
      `/api/org/attendance/me?${params}`,
    );
    setCalendarRecords(body.data);
  }, [calMonth.month, calMonth.year]);

  const loadToday = useCallback(async () => {
    const day = utcDateKey();
    const params = new URLSearchParams({ perPage: "5", from: day, to: day });
    const body = await api<{ success: true; data: AttendanceRecord[] }>(
      `/api/org/attendance/me?${params}`,
    );
    setTodayRecord(body.data.find((row) => row.workDate === day) ?? null);
  }, []);

  const loadHistory = useCallback(
    async (signal?: AbortSignal) => {
      const params = new URLSearchParams({ perPage: "100" });
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      if (filters.status) params.set("status", filters.status);
      if (filters.shiftTypeId) params.set("shiftTypeId", filters.shiftTypeId);
      const body = await api<{ success: true; data: AttendanceRecord[] }>(
        `/api/org/attendance/me?${params}`,
        { signal },
      );
      setHistoryRecords(body.data);
    },
    [filters],
  );

  const loadShiftContext = useCallback(async () => {
    const [shiftResult, profileResult] = await Promise.allSettled([
      api<{ success: true; data: ShiftType[] }>("/api/org/policies/shift-types"),
      api<{ success: true; data: { shift?: AssignedShift | null } }>("/api/org/me/profile"),
    ]);
    if (shiftResult.status === "fulfilled") {
      setShifts(shiftResult.value.data.filter((row) => row.status === "active"));
    }
    if (profileResult.status === "fulfilled") {
      setAssignedShift(profileResult.value.data.shift ?? null);
    }
  }, []);

  const markBoot = (key: "calendar" | "today" | "history" | "shift") => {
    if (bootedRef.current[key]) return;
    bootedRef.current[key] = true;
    if (Object.values(bootedRef.current).every(Boolean)) {
      initialDoneRef.current = true;
      setInitialDone(true);
      setLoading(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    const first = !bootedRef.current.calendar;
    if (!first) setCalBusy(true);
    void loadCalendar()
      .catch((err) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Could not load attendance.");
        }
      })
      .finally(() => {
        if (cancelled) return;
        setCalBusy(false);
        markBoot("calendar");
      });
    return () => {
      cancelled = true;
    };
  }, [loadCalendar, showError]);

  useEffect(() => {
    let cancelled = false;
    void loadToday()
      .catch((err) => {
        if (!cancelled) {
          showError(err instanceof Error ? err.message : "Could not load attendance.");
        }
      })
      .finally(() => {
        if (!cancelled) markBoot("today");
      });
    return () => {
      cancelled = true;
    };
  }, [loadToday, showError]);

  useEffect(() => {
    const controller = new AbortController();
    void loadHistory(controller.signal)
      .catch((err) => {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === "AbortError")
        ) {
          return;
        }
        showError(err instanceof Error ? err.message : "Could not load attendance.");
      })
      .finally(() => {
        if (!controller.signal.aborted) markBoot("history");
      });
    return () => controller.abort();
  }, [loadHistory, showError]);

  useEffect(() => {
    let cancelled = false;
    void loadShiftContext().finally(() => {
      if (!cancelled) markBoot("shift");
    });
    return () => {
      cancelled = true;
    };
  }, [loadShiftContext]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const todayKey = utcDateKey(now);
  const checkedOut = Boolean(todayRecord?.checkOut);
  const inProgress = Boolean(openAttendanceSegment(todayRecord));
  const monthRecordsByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const row of calendarRecords) map.set(row.workDate, row);
    return map;
  }, [calendarRecords]);
  const rosterShift = shifts.find((row) => row.id === assignedShift?.id) ?? null;
  const workingDays = rosterShift?.workingDays ?? [];
  const workDayLabels = workingDays
    .slice()
    .sort((a, b) => a - b)
    .map((day) => WEEKDAY_LABELS[day] ?? String(day));
  const weeklyOffLabels = workingDays.length
    ? WEEKDAY_LABELS.filter((_, index) => !workingDays.includes(index))
    : [];

  const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
  const firstWeekday = new Date(calMonth.year, calMonth.month, 1).getDay();
  const prevMonthDaysCount = new Date(calMonth.year, calMonth.month, 0).getDate();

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
      setTodayRecord(body.data);
      const { from, to } = monthBounds(calMonth.year, calMonth.month);
      if (body.data.workDate >= from && body.data.workDate <= to) {
        setCalendarRecords((current) => upsertRecord(current, body.data));
      }
      const inHistory =
        (!filters.from || body.data.workDate >= filters.from) &&
        (!filters.to || body.data.workDate <= filters.to) &&
        (!filters.status || body.data.status === filters.status) &&
        (!filters.shiftTypeId || body.data.shiftTypeId === filters.shiftTypeId);
      if (inHistory) {
        setHistoryRecords((current) => upsertRecord(current, body.data));
      }
      showSuccess(resolved === "check_out" ? "Checked out." : "Checked in.");
      await loadToday().catch(() => {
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
  //   if (!regForm.workDate || !regForm.reason.trim()) {
  //     showError("Pick a day and enter a reason.");
  //     return;
  //   }
  //   const proposedCheckIn = proposedInstant(regForm.workDate, regForm.checkInTime);
  //   const proposedCheckOut = proposedInstant(regForm.workDate, regForm.checkOutTime);
  //   if (!proposedCheckIn && !proposedCheckOut && !regForm.proposedStatus) {
  //     showError("Enter a corrected check-in, check-out, or status.");
  //     return;
  //   }
  //   if (proposedCheckIn && proposedCheckOut && proposedCheckOut <= proposedCheckIn) {
  //     showError("Check-out must be after check-in.");
  //     return;
  //   }
  //   setRegSaving(true);
  //   try {
  //     await api("/api/org/attendance/regularizations", {
  //       method: "POST",
  //       body: JSON.stringify({
  //         workDate: regForm.workDate,
  //         proposedCheckIn,
  //         proposedCheckOut,
  //         proposedStatus: regForm.proposedStatus || null,
  //         reason: regForm.reason.trim(),
  //       }),
  //     });
  //     showSuccess("Correction request sent for approval.");
  //     setRegModal(false);
  //     await Promise.all([loadMonth(), loadMyRegs()]);
  //   } catch (err) {
  //     showError(err instanceof Error ? err.message : "Could not submit regularization.");
  //   } finally {
  //     setRegSaving(false);
  //   }
  // };

  if (loading && !initialDone && pane === "attendance") {
    return <LoadingMark label="Loading attendance" />;
  }

  return (
    <div className="la-page att-page">
      <header className="la-page-head">
        <div>
          <h1>{pane === "requests" ? "Leave" : pane === "comp-off" ? "Comp Off" : "Attendance"}</h1>
          <p className="lede">
            {pane === "requests"
              ? "Plan time off and keep track of your balance."
              : pane === "comp-off"
                ? "Claim time off for weekends and holidays you worked."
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
            {canCompOff ? (
              <button
                type="button"
                className={`la-segment-btn${pane === "comp-off" ? " is-active" : ""}`}
                role="tab"
                aria-selected={pane === "comp-off"}
                onClick={() => setPane("comp-off")}
              >
                Comp Off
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

      {pane === "comp-off" && canCompOff ? <MyCompOffPanel /> : null}

      {pane === "attendance" ? (
        <>
          {!isEmployed ? (
            <div className="callout" role="status">
              <strong>Operator account</strong>
              <p>Check-in and check-out are available for employed members only.</p>
            </div>
          ) : null}

          {/* Hero Clock Card */}
          <section className="att-hero-card">
            <span className="att-hero-eyebrow">
              {now
                .toLocaleDateString("en-US", {
                  weekday: "long",
                  month: "long",
                  day: "numeric",
                  year: "numeric",
                })
                .toUpperCase()}
            </span>
            <h2 className="att-hero-greeting">
              {greetingForHour(now.getHours())}, {firstName}
            </h2>
            <div className="att-hero-clock-row">
              <div className="att-hero-clock-time">
                <Clock size={24} aria-hidden />
                <strong>
                  {now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })}
                </strong>
              </div>
              <span
                className={`att-status-badge ${
                  inProgress
                    ? "is-in-progress"
                    : checkedOut
                      ? "is-checked-out"
                      : "is-not-checked-in"
                }`}
              >
                {inProgress ? "In Progress" : checkedOut ? "Checked Out" : "Not Checked In"}
              </span>
            </div>
            <div className="att-hero-buttons">
              <button
                type="button"
                className="att-btn-checkin"
                disabled={punchBusy || !isEmployed || inProgress}
                onClick={() => void punch("check_in")}
              >
                <LogIn size={16} aria-hidden />
                <span>{punchBusy && !inProgress ? "Saving…" : "Check In"}</span>
              </button>
              <button
                type="button"
                className="att-btn-checkout"
                disabled={punchBusy || !isEmployed || !inProgress}
                onClick={() => void punch("check_out")}
              >
                <LogOut size={16} aria-hidden />
                <span>{punchBusy && inProgress ? "Saving…" : "Check Out"}</span>
              </button>
            </div>
          </section>

          {/* Today at a glance (5 Cards) */}
          <section className="att-glance-section">
            <h3 className="att-section-title">Today at a glance</h3>
            <div className="att-glance-cards">
              <article className="att-glance-card">
                <div className="att-glance-icon-box is-blue">
                  <LogIn size={18} />
                </div>
                <div className="att-glance-copy">
                  <span className="att-glance-label">Check-in</span>
                  <strong className="att-glance-value">{formatTime(todayRecord?.checkIn)}</strong>
                </div>
              </article>

              <article className="att-glance-card">
                <div className="att-glance-icon-box is-purple">
                  <LogOut size={18} />
                </div>
                <div className="att-glance-copy">
                  <span className="att-glance-label">Check-out</span>
                  <strong className="att-glance-value">{formatTime(todayRecord?.checkOut)}</strong>
                </div>
              </article>

              <article className="att-glance-card">
                <div className="att-glance-icon-box is-green">
                  <Clock size={18} />
                </div>
                <div className="att-glance-copy">
                  <span className="att-glance-label">Total hours</span>
                  <strong className="att-glance-value">
                    {formatHours(todayRecord, now.getTime())}
                  </strong>
                </div>
              </article>

              <article className="att-glance-card">
                <div className="att-glance-icon-box is-amber">
                  <ArrowUpRight size={18} />
                </div>
                <div className="att-glance-copy">
                  <span className="att-glance-label">Late / Early</span>
                  <strong className="att-glance-value">
                    {todayRecord?.status === "late"
                      ? "Late"
                      : todayRecord?.checkIn
                        ? "On time"
                        : "--"}
                  </strong>
                </div>
              </article>

              <article className="att-glance-card">
                <div className="att-glance-icon-box is-teal">
                  <Laptop size={18} />
                </div>
                <div className="att-glance-copy">
                  <span className="att-glance-label">Source</span>
                  <strong className="att-glance-value">
                    {todayRecord?.statusSource
                      ? todayRecord.statusSource.charAt(0).toUpperCase() +
                        todayRecord.statusSource.slice(1)
                      : todayRecord?.checkIn
                        ? "Biometric"
                        : "--"}
                  </strong>
                </div>
              </article>
            </div>
          </section>

          {/* Today intervals if recorded */}
          {todayRecord && todayRecord.segments && todayRecord.segments.length > 1 ? (
            <div className="card card-compact" style={{ marginTop: "-0.5rem" }}>
              <div className="section-head" style={{ marginBottom: "0.5rem" }}>
                <div className="section-head-copy">
                  <h4 style={{ fontSize: "0.95rem", fontWeight: 600, margin: 0 }}>
                    Today&apos;s Punch Intervals
                  </h4>
                </div>
              </div>
              <div className="data-table-wrap">
                <table className="data-table" style={{ fontSize: "0.85rem" }}>
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Check In</th>
                      <th>Check Out</th>
                      <th>Duration</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {todayRecord.segments.map((seg, idx) => {
                      const start = new Date(seg.checkIn).getTime();
                      const end = seg.checkOut ? new Date(seg.checkOut).getTime() : now.getTime();
                      const diffMins = Math.max(0, Math.floor((end - start) / 60000));
                      const hrs = Math.floor(diffMins / 60);
                      const mins = diffMins % 60;
                      const isOpen = !seg.checkOut;
                      return (
                        <tr key={seg.id || idx}>
                          <td>{idx + 1}</td>
                          <td className="is-strong">{formatTime(seg.checkIn)}</td>
                          <td>{seg.checkOut ? formatTime(seg.checkOut) : "—"}</td>
                          <td>{`${hrs}h ${mins}m`}</td>
                          <td>
                            <span
                              className={`att-badge-pill ${isOpen ? "is-pending" : "is-approved"}`}
                            >
                              {isOpen ? "Active" : "Completed"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* Middle Section: Calendar (Left) + Shift & Roster (Right) */}
          <div className="att-middle-grid">
            {/* Monthly Calendar Card */}
            <div className={`att-card-box${calBusy ? " is-busy" : ""}`}>
              <div className="att-cal-header">
                <div className="att-cal-header-title">
                  <span className="att-cal-month-name">
                    {new Date(calMonth.year, calMonth.month, 1).toLocaleString("en-US", {
                      month: "short",
                    })}
                  </span>
                  <span className="att-cal-year">{calMonth.year}</span>
                </div>
                <div className="att-cal-nav">
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    aria-label="Previous month"
                    onClick={() =>
                      setCalMonth((c) => {
                        const d = new Date(c.year, c.month - 1, 1);
                        return { year: d.getFullYear(), month: d.getMonth() };
                      })
                    }
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    aria-label="Next month"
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
              </div>

              <div className="att-cal-grid-new">
                {/* Weekday column headers */}
                {["S", "M", "T", "W", "T", "F", "S"].map((dow, idx) => (
                  <div key={`dow-${idx}`} className="att-cal-dow">
                    {dow}
                  </div>
                ))}

                {/* Previous month padding days */}
                {Array.from({ length: firstWeekday }).map((_, i) => {
                  const dayNum = prevMonthDaysCount - firstWeekday + 1 + i;
                  return (
                    <div key={`prev-${dayNum}`} className="att-cal-cell is-other-month">
                      <span>{dayNum}</span>
                      <span className="att-cal-dot-spacer" />
                    </div>
                  );
                })}

                {/* Current month days */}
                {Array.from({ length: daysInMonth }).map((_, i) => {
                  const day = i + 1;
                  const iso = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                  const rec = monthRecordsByDate.get(iso);
                  const isToday = iso === todayKey;

                  const isLeave = rec?.status === "on_leave" || rec?.status === "leave";
                  let dotClass = "";
                  if (rec && !isLeave) {
                    if (rec.status === "holiday") dotClass = "dot-holiday";
                    else if (rec.status === "weekly_off") dotClass = "dot-off";
                  }

                  return (
                    <div
                      key={iso}
                      className={`att-cal-cell${isLeave ? " is-leave" : isToday ? " is-today" : ""}`}
                    >
                      <span>{day}</span>
                      {dotClass ? (
                        <span className={`att-cal-dot ${dotClass}`} />
                      ) : (
                        <span className="att-cal-dot-spacer" />
                      )}
                    </div>
                  );
                })}

                {/* Next month padding days to complete grid */}
                {Array.from({
                  length: (7 - ((firstWeekday + daysInMonth) % 7)) % 7,
                }).map((_, i) => (
                  <div key={`next-${i + 1}`} className="att-cal-cell is-other-month">
                    <span>{i + 1}</span>
                    <span className="att-cal-dot-spacer" />
                  </div>
                ))}
              </div>

              <div className="att-cal-legend-row">
                <span className="att-legend-item">
                  <span className="att-cal-swatch is-leave" /> Leave
                </span>
                <span className="att-legend-item">
                  <span className="att-cal-dot dot-holiday" /> Holiday
                </span>
                <span className="att-legend-item">
                  <span className="att-cal-dot dot-off" /> Weekly Off
                </span>
              </div>
            </div>

            {/* Shift & Roster Card */}
            <div className="att-card-box">
              <div className="att-roster-header">
                <h3>Shift & roster</h3>
              </div>
              <div className="att-roster-grid-layout">
                {assignedShift ? (
                  <div className="att-roster-item">
                    <div className="att-roster-icon is-blue">
                      <Clock size={18} />
                    </div>
                    <div className="att-roster-content">
                      <span className="att-roster-sub">ACTIVE SHIFT PATTERN</span>
                      <strong className="att-roster-val">
                        {`${assignedShift.name} (${assignedShift.startTime} – ${assignedShift.endTime})`}
                      </strong>
                    </div>
                  </div>
                ) : (
                  <div className="att-roster-item">
                    <div className="att-roster-icon is-blue">
                      <Clock size={18} />
                    </div>
                    <div className="att-roster-content">
                      <span className="att-roster-sub">ACTIVE SHIFT PATTERN</span>
                      <strong className="att-roster-val">No shift assigned.</strong>
                    </div>
                  </div>
                )}

                {workDayLabels.length ? (
                  <div className="att-roster-item">
                    <div className="att-roster-icon is-green">
                      <Calendar size={18} />
                    </div>
                    <div className="att-roster-content">
                      <span className="att-roster-sub">WORK DAYS</span>
                      <strong className="att-roster-val">{workDayLabels.join(", ")}</strong>
                    </div>
                  </div>
                ) : null}

                {weeklyOffLabels.length ? (
                  <div className="att-roster-item">
                    <div className="att-roster-icon is-green">
                      <Calendar size={18} />
                    </div>
                    <div className="att-roster-content">
                      <span className="att-roster-sub">WEEKLY OFFS</span>
                      <strong className="att-roster-val">{weeklyOffLabels.join(", ")}</strong>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* Attendance History Card & Table */}
          <section className="att-history-card">
            <div className="att-history-header-row">
              <h3>Attendance history</h3>
              <div className="att-filters-group">
                <div className="att-filter-pill-field">
                  <span className="att-filter-pill-label">From:</span>
                  <input
                    type="date"
                    className="att-filter-pill-date"
                    value={filters.from}
                    onChange={(e) => setFilters((c) => ({ ...c, from: e.target.value }))}
                    aria-label="From"
                  />
                </div>

                <div className="att-filter-pill-field">
                  <span className="att-filter-pill-label">To:</span>
                  <input
                    type="date"
                    className="att-filter-pill-date"
                    value={filters.to}
                    onChange={(e) => setFilters((c) => ({ ...c, to: e.target.value }))}
                    aria-label="To"
                  />
                </div>

                <select
                  className="att-filter-dropdown"
                  value={filters.status}
                  onChange={(e) => setFilters((c) => ({ ...c, status: e.target.value }))}
                  aria-label="Status"
                >
                  <option value="">Status: All</option>
                  {ATTENDANCE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {statusLabel(s)}
                    </option>
                  ))}
                </select>

                <select
                  className="att-filter-dropdown"
                  value={filters.shiftTypeId}
                  onChange={(e) => setFilters((c) => ({ ...c, shiftTypeId: e.target.value }))}
                  aria-label="Shift"
                >
                  <option value="">Shift: All</option>
                  {shifts.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {historyRecords.length ? (
              <div className="att-table-container">
                <table className="att-custom-table">
                  <thead>
                    <tr>
                      <th>DATE</th>
                      <th>CHECK-IN</th>
                      <th>CHECK-OUT</th>
                      <th>TOTAL HOURS</th>
                      <th>STATUS</th>
                      <th>SHIFT</th>
                      <th>SOURCE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRecords.map((row) => {
                      const statusClass =
                        row.status === "absent"
                          ? ""
                          : row.status === "present" ||
                              row.status === "late" ||
                              row.status === "half_day"
                            ? "is-present"
                            : row.status === "holiday"
                              ? "is-holiday"
                              : row.status === "weekly_off"
                                ? "is-off"
                                : "is-leave";

                      return (
                        <tr key={row.id}>
                          <td className="att-td-date">{formatWorkDate(row.workDate)}</td>
                          <td>{formatTime(row.checkIn)}</td>
                          <td>{formatTime(row.checkOut)}</td>
                          <td>{formatHours(row, now.getTime())}</td>
                          <td>
                            {statusLabel(row.status) ? (
                              <span className={`att-badge-pill ${statusClass}`}>
                                {statusLabel(row.status)}
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>{row.shiftType?.name || row.shiftType?.code || "—"}</td>
                          <td>
                            {row.statusSource
                              ? row.statusSource === "punch"
                                ? "Biometric"
                                : row.statusSource.charAt(0).toUpperCase() +
                                  row.statusSource.slice(1)
                              : row.checkIn
                                ? "Biometric"
                                : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="att-empty-state">
                <p className="att-empty-title">No attendance records yet</p>
                <p className="att-empty-desc">
                  Your check-in and check-out history for this period will show here after you punch
                  for the day using the Check-In button above.
                </p>
              </div>
            )}
          </section>

          {/* Attendance regularization is not in use yet. */}
        </>
      ) : null}
    </div>
  );
}
