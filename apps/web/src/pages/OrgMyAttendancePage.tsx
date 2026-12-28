import TimeField from "@hrms/ui/time-field";
import { formatShiftTime } from "../lib/shift-time";
import Select from "../ui/Select";
import { formatWorkedMinutes, useAverageHours } from "../ui/AverageWorkingHoursCard";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Hourglass,
  LogIn,
  LogOut,
  RotateCcw,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import {
  attendanceSegments,
  attendanceWorkedMinutes,
  formatAttendanceHours,
  openAttendanceSegment,
  todayInTimeZone,
} from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, readUser } from "../lib/auth";
import {
  attendanceStatusLabel,
  correctableDayLabel,
  correctableDays,
  formatWorkDate,
  proposedInstant,
  regularizationDateBounds,
  REGULARIZATION_STATUSES,
  REGULARIZATION_WINDOW_DAYS,
  type CorrectableDay,
} from "../lib/regularization";
import { calendarDayParam, formatDmy } from "../lib/dates";
import type {
  AttendanceRecord,
  AttendanceRegularization,
  LeaveRequest,
  ShiftType,
} from "../lib/types";
import AttendanceCheckoutButton from "../ui/AttendanceCheckoutButton";
import FormModal from "../ui/FormModal";
import FromEntityTag from "../ui/FromEntityTag";
import LoadingMark from "../ui/LoadingMark";
import TablePagination from "../ui/TablePagination";
import OrgMyLeavePage, { LeaveBalanceTable } from "./OrgMyLeavePage";

const ATTENDANCE_STATUSES = [
  "present",
  "late",
  "absent",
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
  isScheduledOff: boolean,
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
  if (isScheduledOff || status === "weekly_off") {
    events.push({ label: "Weekly off", value: "Weekly off" });
  }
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
}: {
  permissions: string[];
  onOpenLeave?: () => void;
  isEmployed?: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const _canRequestCorrection = Boolean(isEmployed);
  const canLeave =
    Boolean(isEmployed) ||
    permissions.includes("leave.create") ||
    permissions.includes("leave.view") ||
    permissions.includes("leave.approve");
  const user = readUser();
  const attendanceTimeZone = activeMembership(user)?.organization.timezone;
  const firstName = user?.firstName?.trim() || "there";
  const [applyOpen, setApplyOpen] = useState(false);
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get("apply") !== "1") return;
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("apply");
    setSearchParams(nextParams, { replace: true });
    setApplyOpen(true);
  }, [searchParams, setSearchParams]);
  const [loading, setLoading] = useState(true);
  const [calBusy, setCalBusy] = useState(false);
  const [calendarRecords, setCalendarRecords] = useState<AttendanceRecord[]>([]);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [historyRecords, setHistoryRecords] = useState<AttendanceRecord[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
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
  // Leave emails link here with ?date=, so open that month with the day selected.
  const linkedDay = calendarDayParam(searchParams.get("date"));
  const [calMonth, setCalMonth] = useState(() => {
    if (linkedDay) {
      return { year: Number(linkedDay.slice(0, 4)), month: Number(linkedDay.slice(5, 7)) - 1 };
    }
    const n = new Date();
    return { year: n.getFullYear(), month: n.getMonth() };
  });
  const [selectedDay, setSelectedDay] = useState<string | null>(linkedDay);
  useEffect(() => {
    if (!searchParams.has("date")) return;
    // Also covers following a link while this page is already open.
    if (linkedDay) {
      const year = Number(linkedDay.slice(0, 4));
      const month = Number(linkedDay.slice(5, 7)) - 1;
      setCalMonth((c) => (c.year === year && c.month === month ? c : { year, month }));
      setSelectedDay(linkedDay);
    }
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete("date");
    setSearchParams(nextParams, { replace: true });
  }, [linkedDay, searchParams, setSearchParams]);
  const averageHours = useAverageHours({
    year: calMonth.year,
    month: calMonth.month,
    refreshKey: todayRecord?.checkOut ? 1 : 0,
  });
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
    setExpandedHistoryId(null);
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
  const [_myRegs, setMyRegs] = useState<AttendanceRegularization[]>([]);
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

  const _openRegModal = async () => {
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
      if (signal?.aborted) return;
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
  const openSegment = openAttendanceSegment(todayRecord);
  const inProgress = Boolean(openSegment);
  const biometricCheckout = openSegment?.source === "biometric";
  useEffect(() => {
    if (!isEmployed || punchBusy) return;
    const refresh = () => {
      if (document.visibilityState === "visible") void loadToday().catch(() => {});
    };
    const interval = window.setInterval(refresh, 30_000);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [isEmployed, loadToday, punchBusy]);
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
  const weeklyOffDays = workingDays.length
    ? WEEKDAY_LABELS.map((_, day) => day).filter((day) => !workingDays.includes(day))
    : [];
  const selectedDayFacts = selectedDay
    ? eventsForDay(
        monthRecordsByDate.get(selectedDay),
        holidayByDate.get(selectedDay) ?? "",
        leaveOnDay(leaveRequests, selectedDay),
        weeklyOffDays.includes(new Date(`${selectedDay}T00:00:00Z`).getUTCDay()),
      )
    : null;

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
                  <AttendanceCheckoutButton
                    className="att-btn-checkout"
                    biometricOnly={biometricCheckout}
                    busy={punchBusy}
                    disabled={!isEmployed}
                    onCheckOut={() => void punch("check_out")}
                  />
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
                  <AttendanceCheckoutButton
                    className="att-btn-checkout"
                    biometricOnly={biometricCheckout}
                    busy={punchBusy && inProgress}
                    disabled={!isEmployed || !inProgress}
                    onCheckOut={() => void punch("check_out")}
                  />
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
                    {formatAttendanceHours(
                      todayRecord,
                      now.getTime(),
                      activeMembership(readUser())?.organization.timezone,
                    )}
                  </strong>
                </div>
              </article>

              <article className="att-glance-card">
                <div className="att-glance-icon-box is-teal">
                  <Hourglass size={18} />
                </div>
                <div
                  className="att-glance-copy"
                  title={`Average worked hours per day in ${new Date(
                    calMonth.year,
                    calMonth.month,
                    1,
                  ).toLocaleString("en-US", { month: "long", year: "numeric" })}`}
                >
                  <span className="att-glance-label">Avg. per day</span>
                  <strong className="att-glance-value">
                    {averageHours.failed
                      ? "—"
                      : !averageHours.data
                        ? "…"
                        : averageHours.data.averageMinutes === null
                          ? "—"
                          : formatWorkedMinutes(averageHours.data.averageMinutes)}
                  </strong>
                </div>
              </article>
            </div>
          </section>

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
                  {selectedDay !== todayKey ||
                  calMonth.year !== Number(todayKey.slice(0, 4)) ||
                  calMonth.month !== Number(todayKey.slice(5, 7)) - 1 ? (
                    <button
                      type="button"
                      className="att-cal-today-btn"
                      onClick={() => {
                        setCalMonth({
                          year: Number(todayKey.slice(0, 4)),
                          month: Number(todayKey.slice(5, 7)) - 1,
                        });
                        setSelectedDay(todayKey);
                        setCalTip(null);
                      }}
                    >
                      <RotateCcw size={14} aria-hidden />
                      Reset
                    </button>
                  ) : null}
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
                {weeklyOffDays.map((day) => (
                  <span
                    key={day}
                    className="att-cal-off-column"
                    style={{ gridColumn: `${day + 1} / span 1` }}
                    aria-hidden
                  />
                ))}
                {WEEKDAY_LABELS.map((day, index) => (
                  <div
                    key={day}
                    className="att-cal-dow"
                    aria-label={weeklyOffDays.includes(index) ? `${day}, weekly off` : day}
                    onMouseEnter={() => setCalTip(null)}
                  >
                    {day[0]}
                  </div>
                ))}

                {/* Previous month padding days */}
                {Array.from({ length: firstWeekday }).map((_, i) => {
                  const dayNum = prevMonthDaysCount - firstWeekday + 1 + i;
                  return (
                    <div
                      key={`prev-${dayNum}`}
                      className={`att-cal-cell is-other-month${weeklyOffDays.includes(i) ? " is-weekly-off" : ""}`}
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
                  const isScheduledOff = weeklyOffDays.includes((firstWeekday + i) % 7);
                  const facts = eventsForDay(
                    monthRecordsByDate.get(iso),
                    holidayByDate.get(iso) ?? "",
                    leaveOnDay(leaveRequests, iso),
                    isScheduledOff,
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
                      className={`att-cal-cell${facts.mark ? ` ${facts.mark}` : ""}${isScheduledOff ? " is-weekly-off" : ""}${isToday ? " is-today" : ""}${selected ? " is-selected" : ""}`}
                      aria-label={isScheduledOff ? `${formatDmy(iso)}, weekly off` : undefined}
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
                    className={`att-cal-cell is-other-month${weeklyOffDays.includes((firstWeekday + daysInMonth + i) % 7) ? " is-weekly-off" : ""}`}
                    onMouseEnter={() => setCalTip(null)}
                  >
                    <span>{i + 1}</span>
                  </div>
                ))}
              </div>

              <div className="att-cal-legend-row">
                {weeklyOffDays.length ? (
                  <span className="att-legend-item">
                    <span className="att-legend-mark is-weekly-off" /> Weekly off
                  </span>
                ) : null}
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
                    {selectedDayFacts?.events.length ? (
                      <ul>
                        {selectedDayFacts.events.map((event) => (
                          <li key={event.label}>
                            {event.value !== event.label ? <span>{event.label}</span> : null}
                            <strong>{event.value}</strong>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p>No events on this day.</p>
                    )}
                  </>
                ) : (
                  <p>Select a day to see weekly offs, holidays, and leave.</p>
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
                          {`${rosterShift.name} (${formatShiftTime(rosterShift.startTime)} – ${formatShiftTime(rosterShift.endTime)})`}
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
              <div className="att-filters-group my-att-history-filters">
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

                <Select
                  compact
                  aria-label="Status"
                  className="att-filter-select"
                  value={filters.status}
                  displayLabel={`Status: ${filters.status ? statusLabel(filters.status) || "Absent" : "All"}`}
                  onChange={(next) => {
                    setFilters((current) => ({ ...current, status: next }));
                  }}
                  options={[
                    { value: "", label: "All" },
                    ...ATTENDANCE_STATUSES.map((value) => ({
                      value,
                      label: statusLabel(value) || "Absent",
                    })),
                  ]}
                />
              </div>
            </div>

            {historyRecords.length ? (
              <div className="att-table-container" data-paginated-table>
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

                      const dateLabel = formatWorkDate(row.workDate);
                      const segments = attendanceSegments(row);
                      const hasPunches = segments.length > 0;
                      const expanded = hasPunches && expandedHistoryId === row.id;
                      const detailsId = `attendance-punches-${row.id}`;
                      const togglePunches = () =>
                        setExpandedHistoryId((current) => (current === row.id ? null : row.id));

                      return (
                        <Fragment key={row.id}>
                          <tr
                            className={hasPunches ? "att-history-expandable" : undefined}
                            onClick={hasPunches ? togglePunches : undefined}
                          >
                            <td className="att-td-date">
                              {hasPunches ? (
                                <button
                                  type="button"
                                  className="text-btn att-history-toggle"
                                  aria-expanded={expanded}
                                  aria-controls={expanded ? detailsId : undefined}
                                  aria-label={`Punch details for ${dateLabel}, ${segments.length} ${segments.length === 1 ? "interval" : "intervals"}`}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    togglePunches();
                                  }}
                                >
                                  <ChevronDown size={14} aria-hidden />
                                  <span>{dateLabel}</span>
                                  <small className="muted">
                                    {segments.length}{" "}
                                    {segments.length === 1 ? "interval" : "intervals"}
                                  </small>
                                </button>
                              ) : (
                                <span className="att-history-date">{dateLabel}</span>
                              )}{" "}
                              <FromEntityTag name={row.fromEntity} />
                            </td>
                            <td>{formatTime(row.checkIn)}</td>
                            <td>{formatTime(row.checkOut)}</td>
                            <td>{formatAttendanceHours(row, now.getTime(), attendanceTimeZone)}</td>
                            <td>
                              {statusLabel(row.status) ? (
                                <span className={`att-badge-pill ${statusClass}`}>
                                  {statusLabel(row.status)}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                          </tr>
                          {expanded ? (
                            <tr id={detailsId} className="att-history-detail">
                              <td colSpan={5}>
                                <div className="att-history-punches">
                                  <table
                                    className="att-custom-table"
                                    aria-label={`Punch details for ${dateLabel}`}
                                  >
                                    <caption>Punch details</caption>
                                    <thead>
                                      <tr>
                                        <th scope="col">Interval</th>
                                        <th scope="col">Check-in</th>
                                        <th scope="col">Check-out</th>
                                        <th scope="col">Duration</th>
                                        <th scope="col">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {segments.map((segment, index) => {
                                        const minutes = attendanceWorkedMinutes(
                                          { ...row, segments: [segment] },
                                          now.getTime(),
                                          attendanceTimeZone,
                                        );
                                        return (
                                          <tr key={index}>
                                            <td>{index + 1}</td>
                                            <td>{formatTime(segment.checkIn)}</td>
                                            <td>{formatTime(segment.checkOut)}</td>
                                            <td>
                                              {minutes === null
                                                ? "—"
                                                : formatWorkedMinutes(minutes)}
                                            </td>
                                            <td>
                                              <span
                                                className={`att-badge-pill ${segment.checkOut ? "is-approved" : "is-pending"}`}
                                              >
                                                {segment.checkOut
                                                  ? "Completed"
                                                  : minutes === null
                                                    ? "Missing check-out"
                                                    : "Active"}
                                              </span>
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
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
            {historyPagination.total > 0 ? (
              <TablePagination
                page={historyPagination.page}
                pageSize={historyPagination.perPage}
                totalItems={historyPagination.total}
                totalPages={historyPagination.totalPages}
                onPageChange={(page) => {
                  setHistoryPage(page);
                  setExpandedHistoryId(null);
                }}
                itemLabel="records"
              />
            ) : null}
          </section>

          {/* Attendance regularization is hidden for now. */}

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
          <Select
            aria-label="Work date"
            value={regForm.workDate}
            onChange={(nextValue) => setRegForm((c) => ({ ...c, workDate: nextValue }))}
            disabled={!regDays?.length}
            required
            options={[
              ...(regDays === null ? [{ value: "", label: "Loading your recent days…" }] : []),
              ...(regDays?.length === 0 ? [{ value: "", label: "No days to correct" }] : []),
              ...(regDays?.map((day) => ({ value: day.date, label: correctableDayLabel(day) })) ??
                []),
            ]}
          />
          <span className="field-help">
            Holidays, weekly offs, approved leave and days already waiting for approval are not
            listed.
          </span>
        </label>
        <div className="grid-2">
          <TimeField
            label="Corrected check-in"
            value={regForm.checkInTime}
            onChange={(checkInTime) => setRegForm((c) => ({ ...c, checkInTime }))}
          />
          <TimeField
            label="Corrected check-out"
            value={regForm.checkOutTime}
            onChange={(checkOutTime) => setRegForm((c) => ({ ...c, checkOutTime }))}
          />
        </div>
        <label>
          Proposed status
          <Select
            aria-label="Proposed status"
            value={regForm.proposedStatus}
            onChange={(nextValue) => setRegForm((c) => ({ ...c, proposedStatus: nextValue }))}
            options={[
              { value: "", label: "Keep current" },
              ...REGULARIZATION_STATUSES.map((s) => ({
                value: s,
                label: attendanceStatusLabel(s),
              })),
            ]}
          />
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
