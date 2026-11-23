import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Clock,
  LogIn,
  LogOut,
  RotateCcw,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import {
  attendanceWorkedMinutes,
  openAttendanceSegment,
  todayInTimeZone,
} from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, readUser } from "../lib/auth";
import {
  attendanceStatusLabel,
  correctableDayLabel,
  correctableDays,
  describeAttendance,
  formatWorkDate,
  proposedInstant,
  regularizationDateBounds,
  REGULARIZATION_STATUSES,
  REGULARIZATION_WINDOW_DAYS,
  type CorrectableDay,
} from "../lib/regularization";
import { formatDmy } from "../lib/dates";
import type {
  AttendanceRecord,
  AttendanceRegularization,
  LeaveRequest,
  ShiftType,
} from "../lib/types";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Button from "../ui/Button";
import OrgMyLeavePage, { LeaveBalanceTable } from "./OrgMyLeavePage";

const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "on_leave",
  "weekly_off",
  "holiday",
  "half_day",
] as const;

const orgTodayKey = (value: Date = new Date()) =>
  todayInTimeZone(activeMembership(readUser())?.organization.timezone, value);

const pendingLeaveMonthName = (year: number, month: number) =>
  new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-GB", {
    month: "short",
    timeZone: "UTC",
  });

const formatPendingLeaveRange = (from: string, to: string) => {
  if (from === to) return formatDmy(from);
  const [fromYear, fromMonth, fromDay] = from.slice(0, 10).split("-").map(Number);
  const [toYear, toMonth, toDay] = to.slice(0, 10).split("-").map(Number);
  if (fromYear === toYear && fromMonth === toMonth) {
    return `${fromDay}–${toDay} ${pendingLeaveMonthName(fromYear!, fromMonth!)} ${fromYear}`;
  }
  if (fromYear === toYear) {
    return `${fromDay} ${pendingLeaveMonthName(fromYear!, fromMonth!)}–${toDay} ${pendingLeaveMonthName(toYear!, toMonth!)} ${fromYear}`;
  }
  return `${formatDmy(from)} – ${formatDmy(to)}`;
};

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
  workingDays?: number[];
};

type CatalogShift = ShiftType & { createdAt?: string };

type HolidayCalendarRow = {
  status: string;
  holidays?: Array<{ date: string; name?: string }>;
};

type DayLeave = {
  type: string;
  reason: string;
  portion: "am" | "pm" | null;
};

const dateOnly = (value: string) => value.slice(0, 10);

const halfPortion = (row: LeaveRequest, iso: string): "am" | "pm" | null => {
  const start = dateOnly(row.startDate);
  const end = dateOnly(row.endDate);
  if (iso < start || iso > end) return null;
  const portion = (value: string | null | undefined) =>
    value === "am" || value === "pm" ? value : null;
  if (start === end) return portion(row.startHalfDay) ?? portion(row.endHalfDay);
  if (iso === start) return portion(row.startHalfDay);
  if (iso === end) return portion(row.endHalfDay);
  return null;
};

const leaveOnDay = (rows: LeaveRequest[], iso: string): DayLeave | null => {
  const match = rows.find((row) => {
    if (row.status !== "approved") return false;
    return iso >= dateOnly(row.startDate) && iso <= dateOnly(row.endDate);
  });
  if (!match) return null;
  return {
    type: match.leaveType?.name ?? "Leave",
    reason: match.reason?.trim() ?? "",
    portion: halfPortion(match, iso),
  };
};

const eventsForDay = (
  record: AttendanceRecord | undefined,
  holidayName: string,
  leave: DayLeave | null,
) => {
  const status = record?.status;
  const isHoliday = Boolean(holidayName) || status === "holiday";
  const portion = leave?.portion ?? null;
  const isHalfDay = !isHoliday && (status === "half_day" || (!status && Boolean(portion)));
  const isLeave =
    !isHoliday &&
    !isHalfDay &&
    (status === "on_leave" || status === "leave" || (!status && Boolean(leave) && !portion));
  const events: Array<{ label: string; value: string }> = [];
  if (isHoliday) events.push({ label: "Holiday", value: holidayName || "Holiday" });
  if (leave && (isLeave || isHalfDay)) {
    events.push({ label: portion ? "Half day" : "Leave", value: leave.type });
  } else if (isHalfDay) {
    events.push({ label: "Half day", value: "Half day" });
  } else if (isLeave) {
    events.push({ label: "Leave", value: "Leave" });
  }
  const mark = isHoliday
    ? "is-holiday"
    : isHalfDay
      ? portion === "pm"
        ? "is-half-pm"
        : "is-half-am"
      : isLeave
        ? "is-leave"
        : "";
  return { mark, events };
};

const workingDayNumbers = (value: unknown): number[] =>
  Array.isArray(value)
    ? value.filter((day): day is number => typeof day === "number" && day >= 0 && day <= 6)
    : [];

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
  isEmployed = true,
  initialPane = "attendance",
}: {
  permissions: string[];
  onOpenLeave?: () => void;
  isEmployed?: boolean;
  initialPane?: "attendance" | "requests";
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canRequestCorrection = Boolean(isEmployed);
  const canLeave =
    Boolean(isEmployed) ||
    permissions.includes("leave.create") ||
    permissions.includes("leave.view") ||
    permissions.includes("leave.approve");
  const user = readUser();
  const firstName = user?.firstName?.trim() || "there";
  const [applyOpen, setApplyOpen] = useState(initialPane === "requests" && canLeave);
  const [loading, setLoading] = useState(true);
  const [calBusy, setCalBusy] = useState(false);
  const [calendarRecords, setCalendarRecords] = useState<AttendanceRecord[]>([]);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [historyRecords, setHistoryRecords] = useState<AttendanceRecord[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPagination, setHistoryPagination] = useState({
    page: 1,
    perPage: 10,
    total: 0,
    totalPages: 1,
  });
  const [shifts, setShifts] = useState<CatalogShift[]>([]);
  const [assignedShift, setAssignedShift] = useState<AssignedShift | null>(null);
  const [holidayDates, setHolidayDates] = useState<Array<{ date: string; name: string }>>([]);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [punchBusy, setPunchBusy] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [calMonth, setCalMonth] = useState(() => {
    const n = new Date();
    return { year: n.getFullYear(), month: n.getMonth() };
  });
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [calTip, setCalTip] = useState<{ text: string; left: number } | null>(null);
  const calLaneRef = useRef<HTMLDivElement>(null);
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
  useEffect(() => {
    setHistoryPage(1);
  }, [filters.from, filters.to, filters.status, filters.shiftTypeId]);
  const [initialDone, setInitialDone] = useState(false);
  const initialDoneRef = useRef(false);
  const bootedRef = useRef({ calendar: false, today: false, history: false, shift: false });

  const [regModal, setRegModal] = useState(false);
  const [regSaving, setRegSaving] = useState(false);
  const [regForm, setRegForm] = useState({
    workDate: "",
    checkInTime: "09:00",
    checkOutTime: "18:00",
    proposedStatus: "",
    reason: "",
  });
  const [myRegs, setMyRegs] = useState<AttendanceRegularization[]>([]);
  const [regDays, setRegDays] = useState<CorrectableDay[] | null>(null);

  const loadMyRegs = useCallback(async () => {
    const body = await api<{ success: true; data: AttendanceRegularization[] }>(
      "/api/org/attendance/regularizations/me",
    );
    setMyRegs(body.data);
    return body.data;
  }, []);

  useEffect(() => {
    if (!isEmployed) return;
    void loadMyRegs().catch(() => {});
  }, [isEmployed, loadMyRegs]);

  const openRegModal = async () => {
    setRegDays(null);
    setRegModal(true);
    try {
      const { min, max } = regularizationDateBounds();
      const [windowBody, regs] = await Promise.all([
        api<{ success: true; data: AttendanceRecord[] }>(
          `/api/org/attendance/me?${new URLSearchParams({ from: min, to: max, perPage: "100" })}`,
        ),
        loadMyRegs(),
      ]);
      const days = correctableDays({
        recordsByDate: new Map(windowBody.data.map((row) => [row.workDate, row])),
        workingDays: shifts[0]?.workingDays,
        pendingDates: new Set(
          regs.filter((r) => r.status === "pending").map((r) => r.record?.workDate ?? ""),
        ),
      });
      setRegDays(days);
      setRegForm({
        workDate: days[0]?.date ?? "",
        checkInTime: "09:00",
        checkOutTime: "18:00",
        proposedStatus: "",
        reason: "",
      });
    } catch (err) {
      setRegDays([]);
      showError(err instanceof Error ? err.message : "Could not load your recent days.");
    }
  };

  const loadCalendar = useCallback(async () => {
    const { from, to } = monthBounds(calMonth.year, calMonth.month);
    const params = new URLSearchParams({ perPage: "100", from, to });
    const [body, leaves] = await Promise.all([
      api<{ success: true; data: AttendanceRecord[] }>(`/api/org/attendance/me?${params}`),
      api<{ success: true; data: LeaveRequest[] }>("/api/org/leave/requests?mine=true").catch(
        () => ({ success: true as const, data: [] as LeaveRequest[] }),
      ),
    ]);
    setCalendarRecords(body.data);
    setLeaveRequests(leaves.data);
  }, [calMonth.month, calMonth.year]);

  const loadToday = useCallback(async () => {
    const day = orgTodayKey();
    const params = new URLSearchParams({ perPage: "5", from: day, to: day });
    const body = await api<{ success: true; data: AttendanceRecord[] }>(
      `/api/org/attendance/me?${params}`,
    );
    setTodayRecord(body.data.find((row) => row.workDate === day) ?? null);
  }, []);

  const loadHistory = useCallback(
    async (signal?: AbortSignal) => {
      const params = new URLSearchParams({ page: String(historyPage), perPage: "10" });
      if (filters.from) params.set("from", filters.from);
      if (filters.to) params.set("to", filters.to);
      if (filters.status) params.set("status", filters.status);
      if (filters.shiftTypeId) params.set("shiftTypeId", filters.shiftTypeId);
      const body = await api<{
        success: true;
        data: AttendanceRecord[];
        pagination: { page: number; perPage: number; total: number; totalPages: number };
      }>(`/api/org/attendance/me?${params}`, { signal });
      setHistoryRecords(body.data);
      setHistoryPagination(body.pagination);
    },
    [filters, historyPage],
  );

  const loadShiftContext = useCallback(async () => {
    const [shiftResult, profileResult, holidayResult] = await Promise.allSettled([
      api<{ success: true; data: CatalogShift[] }>("/api/org/policies/shift-types"),
      api<{ success: true; data: { shift?: AssignedShift | null } }>("/api/org/me/profile"),
      api<{ success: true; data: HolidayCalendarRow[] }>(
        "/api/org/holiday-calendars?includeHolidays=true",
      ),
    ]);
    if (shiftResult.status === "fulfilled") {
      setShifts(shiftResult.value.data.filter((row) => row.status === "active"));
    }
    if (profileResult.status === "fulfilled") {
      setAssignedShift(profileResult.value.data.shift ?? null);
    }
    if (holidayResult.status === "fulfilled") {
      const names = new Map<string, string[]>();
      for (const calendar of holidayResult.value.data) {
        if (calendar.status && calendar.status !== "active") continue;
        for (const holiday of calendar.holidays ?? []) {
          if (!holiday.date) continue;
          const date = holiday.date.slice(0, 10);
          const label = holiday.name?.trim() || "Holiday";
          const current = names.get(date) ?? [];
          if (!current.includes(label)) current.push(label);
          names.set(date, current);
        }
      }
      setHolidayDates([...names].map(([date, list]) => ({ date, name: list.join(", ") })));
    } else {
      showError(
        holidayResult.reason instanceof Error
          ? holidayResult.reason.message
          : "Could not load holidays.",
      );
    }
  }, [showError]);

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

  const todayKey = orgTodayKey(now);
  const checkedOut = Boolean(todayRecord?.checkOut);
  const inProgress = Boolean(openAttendanceSegment(todayRecord));
  const monthRecordsByDate = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const row of calendarRecords) map.set(row.workDate, row);
    return map;
  }, [calendarRecords]);
  const holidayByDate = useMemo(() => {
    const map = new Map<string, string>();
    for (const holiday of holidayDates) map.set(holiday.date, holiday.name);
    return map;
  }, [holidayDates]);
  const rosterShift = useMemo(() => {
    const assigned = assignedShift
      ? (shifts.find((row) => row.id === assignedShift.id) ?? null)
      : null;
    if (assigned) return assigned;
    if (assignedShift) {
      return {
        id: assignedShift.id,
        name: assignedShift.name,
        code: "",
        startTime: assignedShift.startTime,
        endTime: assignedShift.endTime,
        workingDays: workingDayNumbers(assignedShift.workingDays),
        breakMinutes: 0,
        status: "active",
      } satisfies CatalogShift;
    }
    return (
      shifts.slice().toSorted((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""))[0] ??
      null
    );
  }, [assignedShift, shifts]);
  const workingDays = workingDayNumbers(rosterShift?.workingDays);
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

  const submitRegularization = async () => {
    if (!regForm.workDate || !regForm.reason.trim()) {
      showError("Pick a day and enter a reason.");
      return;
    }
    const proposedCheckIn = proposedInstant(regForm.workDate, regForm.checkInTime);
    const proposedCheckOut = proposedInstant(regForm.workDate, regForm.checkOutTime);
    if (!proposedCheckIn && !proposedCheckOut && !regForm.proposedStatus) {
      showError("Enter a corrected check-in, check-out, or status.");
      return;
    }
    if (proposedCheckIn && proposedCheckOut && proposedCheckOut <= proposedCheckIn) {
      showError("Check-out must be after check-in.");
      return;
    }
    setRegSaving(true);
    try {
      await api("/api/org/attendance/regularizations", {
        method: "POST",
        body: JSON.stringify({
          workDate: regForm.workDate,
          proposedCheckIn,
          proposedCheckOut,
          proposedStatus: regForm.proposedStatus || null,
          reason: regForm.reason.trim(),
        }),
      });
      showSuccess("Correction request sent for approval.");
      setRegModal(false);
      await Promise.all([loadCalendar(), loadMyRegs()]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit regularization.");
    } finally {
      setRegSaving(false);
    }
  };

  if (loading && !initialDone) {
    return <LoadingMark label="Loading attendance" />;
  }

  return (
    <div className="la-page att-page">
      {canLeave ? null : (
        <header className="la-page-head">
          <div>
            <h1>Attendance & Leave</h1>
          </div>
        </header>
      )}
      {!isEmployed ? (
        <div className="callout" role="status">
          <strong>Operator account</strong>
          <p>Check-in and check-out are available for employed members only.</p>
        </div>
      ) : null}

      <div className={canLeave ? "att-with-balance" : undefined}>
        <div className="att-with-balance-main">
          {canLeave ? (
            <header className="la-page-head att-page-head">
              <div>
                <h1>Attendance & Leave</h1>
              </div>
              <div className="att-hero-buttons">
                {inProgress ? (
                  <button
                    type="button"
                    className="att-btn-checkout"
                    disabled={punchBusy || !isEmployed}
                    onClick={() => void punch("check_out")}
                  >
                    <LogOut size={16} aria-hidden />
                    <span>{punchBusy ? "Saving…" : "Check Out"}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="att-btn-checkin"
                    disabled={punchBusy || !isEmployed}
                    onClick={() => void punch("check_in")}
                  >
                    <LogIn size={16} aria-hidden />
                    <span>{punchBusy ? "Saving…" : "Check In"}</span>
                  </button>
                )}
              </div>
            </header>
          ) : null}
          {/* Check-in lives on the dashboard. This greeting stays for attendance-only accounts. */}
          {canLeave ? null : (
            <section className="att-hero-card">
              <div className="att-hero-main">
                <span className="att-hero-eyebrow">{formatDmy(now)}</span>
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
              </div>
            </section>
          )}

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
                  <CalendarOff size={18} />
                </div>
                <div className="att-glance-copy">
                  <span className="att-glance-label">Week off</span>
                  <strong className="att-glance-value">
                    {weeklyOffLabels.length ? weeklyOffLabels.join(", ") : "None"}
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
          <div className={`att-middle-grid${canLeave ? " is-with-roster" : ""}`}>
            {/* Monthly Calendar Card */}
            <div className={`att-card-box${calBusy ? " is-busy" : ""}`}>
              <div className="att-cal-header">
                <div className="att-cal-header-title">
                  <span className="att-cal-month-name">
                    {new Date(calMonth.year, calMonth.month, 1).toLocaleString("en-US", {
                      month: "long",
                    })}
                  </span>
                  <span className="att-cal-year">{calMonth.year}</span>
                </div>
                <div className="att-cal-nav">
                  <button
                    type="button"
                    className="att-cal-today-btn"
                    onClick={() => {
                      const n = new Date();
                      setCalMonth({ year: n.getFullYear(), month: n.getMonth() });
                      setSelectedDay(todayKey);
                      setCalTip(null);
                    }}
                  >
                    <RotateCcw size={14} aria-hidden />
                    Reset
                  </button>
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    aria-label="Previous month"
                    onClick={() => {
                      setCalTip(null);
                      setCalMonth((c) => {
                        const d = new Date(c.year, c.month - 1, 1);
                        return { year: d.getFullYear(), month: d.getMonth() };
                      });
                    }}
                  >
                    <ChevronLeft size={16} aria-hidden />
                  </button>
                  <button
                    type="button"
                    className="att-cal-nav-btn"
                    aria-label="Next month"
                    onClick={() => {
                      setCalTip(null);
                      setCalMonth((c) => {
                        const d = new Date(c.year, c.month + 1, 1);
                        return { year: d.getFullYear(), month: d.getMonth() };
                      });
                    }}
                  >
                    <ChevronRight size={16} aria-hidden />
                  </button>
                </div>
              </div>

              <div className="att-cal-tip-lane" ref={calLaneRef}>
                {calTip ? (
                  <div className="att-cal-tip is-open" style={{ left: calTip.left }} role="tooltip">
                    {calTip.text}
                  </div>
                ) : null}
              </div>

              <div className="att-cal-grid-new" onMouseLeave={() => setCalTip(null)}>
                {/* Weekday column headers */}
                {["S", "M", "T", "W", "T", "F", "S"].map((dow, idx) => (
                  <div
                    key={`dow-${idx}`}
                    className="att-cal-dow"
                    onMouseEnter={() => setCalTip(null)}
                  >
                    {dow}
                  </div>
                ))}

                {/* Previous month padding days */}
                {Array.from({ length: firstWeekday }).map((_, i) => {
                  const dayNum = prevMonthDaysCount - firstWeekday + 1 + i;
                  return (
                    <div
                      key={`prev-${dayNum}`}
                      className="att-cal-cell is-other-month"
                      onMouseEnter={() => setCalTip(null)}
                    >
                      <span>{dayNum}</span>
                    </div>
                  );
                })}

                {/* Current month days */}
                {Array.from({ length: daysInMonth }).map((_, i) => {
                  const day = i + 1;
                  const iso = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
                  const facts = eventsForDay(
                    monthRecordsByDate.get(iso),
                    holidayByDate.get(iso) ?? "",
                    leaveOnDay(leaveRequests, iso),
                  );
                  const isToday = iso === todayKey;
                  const selected = iso === selectedDay;

                  const tipText = facts.events
                    .map((event) =>
                      event.value && event.value !== event.label
                        ? `${event.label}: ${event.value}`
                        : event.value || event.label,
                    )
                    .join(" · ");
                  return (
                    <button
                      key={iso}
                      type="button"
                      className={`att-cal-cell${facts.mark ? ` ${facts.mark}` : ""}${isToday ? " is-today" : ""}${selected ? " is-selected" : ""}`}
                      aria-pressed={selected}
                      onClick={() => setSelectedDay(iso)}
                      onMouseEnter={(event) => {
                        if (!tipText || !calLaneRef.current) {
                          setCalTip(null);
                          return;
                        }
                        const lane = calLaneRef.current.getBoundingClientRect();
                        const cell = event.currentTarget.getBoundingClientRect();
                        const center = cell.left + cell.width / 2 - lane.left;
                        const half = Math.min(
                          lane.width / 2 - 8,
                          Math.max(48, tipText.length * 3.6),
                        );
                        const left = Math.min(
                          Math.max(center, half),
                          Math.max(half, lane.width - half),
                        );
                        setCalTip({ text: tipText, left });
                      }}
                    >
                      <span className="att-cal-num">{day}</span>
                    </button>
                  );
                })}

                {/* Next month padding days to complete grid */}
                {Array.from({
                  length: (7 - ((firstWeekday + daysInMonth) % 7)) % 7,
                }).map((_, i) => (
                  <div
                    key={`next-${i + 1}`}
                    className="att-cal-cell is-other-month"
                    onMouseEnter={() => setCalTip(null)}
                  >
                    <span>{i + 1}</span>
                  </div>
                ))}
              </div>

              <div className="att-cal-legend-row">
                <span className="att-legend-item">
                  <span className="att-legend-mark is-leave" /> Leave
                </span>
                <span className="att-legend-item">
                  <span className="att-legend-mark is-half-day" /> Half day
                </span>
                <span className="att-legend-item">
                  <span className="att-legend-mark is-holiday" /> Holiday
                </span>
              </div>
              <div className="att-day-detail" aria-live="polite">
                {selectedDay ? (
                  <>
                    <strong>{formatDmy(selectedDay)}</strong>
                    {eventsForDay(
                      monthRecordsByDate.get(selectedDay),
                      holidayByDate.get(selectedDay) ?? "",
                      leaveOnDay(leaveRequests, selectedDay),
                    ).events.length ? (
                      <ul>
                        {eventsForDay(
                          monthRecordsByDate.get(selectedDay),
                          holidayByDate.get(selectedDay) ?? "",
                          leaveOnDay(leaveRequests, selectedDay),
                        ).events.map((event) => (
                          <li key={event.label}>
                            <span>{event.label}</span>
                            <strong>{event.value}</strong>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>No events on this day.</p>
                    )}
                  </>
                ) : (
                  <p>Select a day to see holidays and leave.</p>
                )}
              </div>
            </div>

            {canLeave ? (
              <div className="att-roster-side">
                <section
                  className="att-card-box att-pending-card"
                  aria-label="Pending leave requests"
                >
                  <h3>Pending leave requests</h3>
                  {leaveRequests.some((row) => row.status === "pending") ? (
                    <div className="att-table-container">
                      <table className="att-custom-table">
                        <thead>
                          <tr>
                            <th>Leave type</th>
                            <th>Dates</th>
                            <th>Days</th>
                          </tr>
                        </thead>
                        <tbody>
                          {leaveRequests
                            .filter((row) => row.status === "pending")
                            .map((row) => {
                              const from = row.startDate.slice(0, 10);
                              const to = row.endDate.slice(0, 10);
                              return (
                                <tr key={row.id}>
                                  <td>{row.leaveType?.name ?? "Leave"}</td>
                                  <td>{formatPendingLeaveRange(from, to)}</td>
                                  <td>{row.dayCount}</td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="att-pending-empty">
                      <img src="/images/pending-leave-empty.png" alt="" aria-hidden="true" />
                      <strong>All caught up!</strong>
                      <p>You have no pending leave requests at the moment.</p>
                    </div>
                  )}
                </section>
              </div>
            ) : null}

            {/* Shift stays here when leave is not on this page. Employees see leave details instead. */}
            {canLeave ? null : (
              <div className="att-card-box">
                <div className="att-roster-header">
                  <h3>Shift & roster</h3>
                </div>
                <div className="att-roster-grid-layout">
                  {rosterShift ? (
                    <div className="att-roster-item">
                      <div className="att-roster-icon is-blue">
                        <Clock size={18} />
                      </div>
                      <div className="att-roster-content">
                        <span className="att-roster-sub">ACTIVE SHIFT PATTERN</span>
                        <strong className="att-roster-val">
                          {`${rosterShift.name} (${rosterShift.startTime} – ${rosterShift.endTime})`}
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
                </div>
              </div>
            )}
          </div>

          <section className="att-history-card">
            <div className="att-history-header-row">
              <h3>Attendance history</h3>
              <div className="att-filters-group">
                <div className="att-filter-pill-field">
                  <input
                    type="date"
                    className="att-filter-pill-date"
                    value={filters.from}
                    max={filters.to || undefined}
                    onChange={(e) =>
                      setFilters((current) => ({ ...current, from: e.target.value }))
                    }
                    aria-label="From"
                  />
                </div>

                <div className="att-filter-pill-field">
                  <input
                    type="date"
                    className="att-filter-pill-date"
                    value={filters.to}
                    min={filters.from || undefined}
                    onChange={(e) => setFilters((current) => ({ ...current, to: e.target.value }))}
                    aria-label="To"
                  />
                </div>

                {filters.from || filters.to ? (
                  <button
                    type="button"
                    className="att-range-reset-btn"
                    onClick={() => setFilters((current) => ({ ...current, from: "", to: "" }))}
                    title="Reset date range"
                  >
                    Reset
                  </button>
                ) : null}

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
              </div>
            </div>

            {historyRecords.length ? (
              <div className="att-table-container">
                <table className="att-custom-table att-history-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Check-in</th>
                      <th>Check-out</th>
                      <th>Total hours</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyRecords.map((row) => {
                      const statusClass =
                        row.status === "absent"
                          ? ""
                          : row.status === "half_day"
                            ? "is-half-day"
                            : row.status === "present" || row.status === "late"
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
                            <div
                              style={{
                                display: "inline-flex",
                                alignItems: "center",
                                gap: "0.35rem",
                              }}
                            >
                              {statusLabel(row.status) ? (
                                <span className={`att-badge-pill ${statusClass}`}>
                                  {statusLabel(row.status)}
                                </span>
                              ) : (
                                "—"
                              )}
                              {row.statusSource && row.statusSource !== "engine" ? (
                                <span
                                  style={{
                                    fontSize: "0.68rem",
                                    padding: "0.1rem 0.35rem",
                                    borderRadius: "0.25rem",
                                    fontWeight: 600,
                                    background: "rgba(0,0,0,0.06)",
                                    color: "var(--muted)",
                                    textTransform: "capitalize",
                                  }}
                                  title={`Source: ${row.statusSource}`}
                                >
                                  {row.statusSource}
                                </span>
                              ) : null}
                            </div>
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
                  for the day from the dashboard.
                </p>
              </div>
            )}
            {historyPagination.totalPages > 1 ? (
              <div className="att-history-pagination" aria-label="Attendance history pagination">
                <span>
                  Showing {(historyPagination.page - 1) * historyPagination.perPage + 1}–
                  {Math.min(
                    historyPagination.page * historyPagination.perPage,
                    historyPagination.total,
                  )}{" "}
                  of {historyPagination.total}
                </span>
                <div className="ep-pagination-controls">
                  <button
                    type="button"
                    className="ep-page-btn"
                    aria-label="Previous page"
                    disabled={historyPage <= 1}
                    onClick={() => setHistoryPage((page) => Math.max(1, page - 1))}
                  >
                    <ChevronLeft size={16} aria-hidden />
                  </button>
                  <span className="ep-page-number">
                    {historyPage} / {historyPagination.totalPages}
                  </span>
                  <button
                    type="button"
                    className="ep-page-btn"
                    aria-label="Next page"
                    disabled={historyPage >= historyPagination.totalPages}
                    onClick={() =>
                      setHistoryPage((page) => Math.min(historyPagination.totalPages, page + 1))
                    }
                  >
                    <ChevronRight size={16} aria-hidden />
                  </button>
                </div>
              </div>
            ) : null}
          </section>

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

          {canLeave ? (
            <OrgMyLeavePage
              permissions={permissions}
              isEmployed={isEmployed}
              embedded
              combined
              initialApplyOpen={applyOpen}
              onClearInitialApply={() => setApplyOpen(false)}
              onChanged={() => loadCalendar()}
            />
          ) : null}
        </div>
        {canLeave ? <LeaveBalanceTable onApply={() => setApplyOpen(true)} /> : null}
      </div>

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
    </div>
  );
}
