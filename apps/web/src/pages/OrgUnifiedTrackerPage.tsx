import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Users, X } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  isAuthoritativeTrackerEmployeeUnavailable,
  isTrackerEmployeeValidatedForContext,
  trackerEmployeeIsEligible,
} from "../lib/tracker-selection";
import { attendanceModuleEnabled, leaveModuleEnabled } from "../lib/module-access";
import type { LeaveBalance } from "../lib/types";
import { useModalLayer } from "../ui/modal-layer";
import AttendanceCalendarCard, {
  eventsForDay,
  formatDisplayDate,
  formatDuration,
  formatTime,
  leaveOnDay,
  type CalendarAttendanceRecord,
  type CalendarLeaveRequest,
} from "../ui/AttendanceCalendarCard";
import AverageWorkingHoursCard from "../ui/AverageWorkingHoursCard";
import TrackerEmployeeSelect, { type TrackerEmployeeOption } from "../ui/TrackerEmployeeSelect";
import OrgLeaveTrackerPage from "./OrgLeaveTrackerPage";
import type { OrgTrackerView } from "../lib/org-tracker-routing";
import OrgAttendancePage from "./OrgAttendancePage";

const personLabel = (person: TrackerEmployeeOption) => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ");
  const label = name || person.employeeNumber || "Employee";
  return name && person.employeeNumber ? `${label} (${person.employeeNumber})` : label;
};

const pad2 = (n: number) => String(n).padStart(2, "0");

type HolidayCalendarRow = {
  id: string;
  status?: string;
  holidays?: Array<{ date: string; name: string }>;
};

const formatTodayIso = () => {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
};

export default function OrgUnifiedTrackerPage({
  permissions,
  isEmployed = true,
  currentMembershipId,
  organizationContextKey = "",
  modules,
  onRecordLeave,
  recordLeaveOpen = false,
  refreshSignal = 0,
  trackerView = "attendance",
  canViewAttendance = false,
  canViewLeave = false,
  onTrackerViewChange,
  canAdjustLeaveBalance = false,
  onAdjustLeaveBalance,
}: {
  permissions: string[];
  isEmployed?: boolean;
  currentMembershipId?: string;
  organizationContextKey?: string;
  modules?: ReadonlyArray<{ id: string; enabled?: boolean }>;
  onRecordLeave?: (context: { membershipId: string; label: string; date: string }) => void;
  recordLeaveOpen?: boolean;
  refreshSignal?: number;
  trackerView?: OrgTrackerView;
  canViewAttendance?: boolean;
  canViewLeave?: boolean;
  onTrackerViewChange?: (view: OrgTrackerView) => void;
  canAdjustLeaveBalance?: boolean;
  onAdjustLeaveBalance?: (context: { membershipId: string; label: string } | null) => void;
}) {
  const { showError } = useAppSnackbar();
  const todayKey = useMemo(() => formatTodayIso(), []);
  const [calMonth, setCalMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDay, setSelectedDay] = useState<string>(todayKey);
  const [selectedDateVersion, setSelectedDateVersion] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsPopupRef = useRef<HTMLDivElement | null>(null);
  const isDetailsTopLayer = useModalLayer(detailsOpen);

  const [selectedEmployeeState, setSelectedEmployeeState] = useState<{
    key: string;
    validatedFor: string | null;
    employee: TrackerEmployeeOption;
  } | null>(null);
  const [selectedEligibilityError, setSelectedEligibilityError] = useState(false);
  const [selectedEligibilityRetry, setSelectedEligibilityRetry] = useState(0);
  const [selectionMode, setSelectionMode] = useState<"all" | "employee">("all");
  const [selectedMembershipId, setSelectedMembershipId] = useState<string>("");
  const permissionContextKey = permissions.join(",");
  const moduleContextKey = (modules ?? [])
    .map((module) => `${module.id}:${module.enabled !== false}`)
    .join(",");
  const rosterContextKey = [
    organizationContextKey,
    permissionContextKey,
    moduleContextKey,
    currentMembershipId ?? "",
    isEmployed ? "employed" : "not-employed",
    refreshSignal,
  ].join("|");
  const selectedEligibilityKey = `${rosterContextKey}|${trackerView}|${selectedMembershipId}`;
  const selectedCandidateKey = `${rosterContextKey}|${selectedMembershipId}`;
  const selectedCandidate =
    selectedEmployeeState?.key === selectedCandidateKey ? selectedEmployeeState.employee : null;
  const selectedEmployee =
    selectedCandidate &&
    isTrackerEmployeeValidatedForContext(
      selectedEmployeeState?.validatedFor,
      selectedEligibilityKey,
    )
      ? selectedCandidate
      : null;
  const canViewAttendancePermission =
    permissions.includes("attendance.view") && (!modules || attendanceModuleEnabled(modules));
  const canViewLeavePermission =
    permissions.some((permission) =>
      ["leave.view", "leave.approve", "leave.edit", "leave.delete"].includes(permission),
    ) &&
    (!modules || leaveModuleEnabled(modules));

  // Sync if parent explicitly passes a membershipId or entity switches
  useEffect(() => {
    setDetailsOpen(false);
    setSelectionMode("all");
    setSelectedMembershipId("");
    setSelectedEmployeeState(null);
  }, [isEmployed, currentMembershipId, organizationContextKey]);

  useEffect(() => {
    setSelectedEmployeeState(null);
  }, [rosterContextKey]);

  useEffect(() => {
    if (trackerView !== "attendance") setDetailsOpen(false);
  }, [trackerView, organizationContextKey]);

  useEffect(() => {
    if (recordLeaveOpen) setDetailsOpen(false);
  }, [recordLeaveOpen]);

  useEffect(() => {
    if (selectionMode !== "employee" || !selectedMembershipId || selectedEmployee) return;
    let cancelled = false;
    setSelectedEligibilityError(false);
    const params = new URLSearchParams({
      membershipId: selectedMembershipId,
      tracker: trackerView,
    });
    void api<{ success: true; data: { members: TrackerEmployeeOption[] } }>(
      `/api/org/tracker/employees?${params}`,
    )
      .then((body) => {
        if (cancelled) return;
        const employee = body.data.members[0];
        if (employee && trackerEmployeeIsEligible(employee, trackerView)) {
          setSelectedEmployeeState({
            key: selectedCandidateKey,
            validatedFor: selectedEligibilityKey,
            employee,
          });
          return;
        }
        if (!employee) {
          setSelectedEligibilityError(true);
          showError("Could not verify this employee’s access. Retry to try again.");
          return;
        }
        if (!trackerEmployeeIsEligible(employee, trackerView)) {
          setSelectedEligibilityError(true);
          showError("Could not verify this employee’s access. Retry to try again.");
          return;
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        if (error instanceof ApiError && isAuthoritativeTrackerEmployeeUnavailable(error)) {
          setSelectionMode("all");
          setSelectedMembershipId("");
          setSelectedEmployeeState(null);
          setDetailsOpen(false);
          showError("The selected employee is no longer available in your tracker access scope.");
          return;
        }
        setSelectedEligibilityError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [
    selectionMode,
    selectedMembershipId,
    selectedEmployee,
    trackerView,
    selectedEligibilityKey,
    selectedEligibilityRetry,
    showError,
  ]);

  // Calendar, Leave Balances, and Holidays state
  const [calBusy, setCalBusy] = useState(false);
  const [calRecords, setCalRecords] = useState<CalendarAttendanceRecord[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<CalendarLeaveRequest[]>([]);
  const [holidayByDate, setHolidayByDate] = useState<Map<string, string>>(() => new Map());
  const [holidayDataContext, setHolidayDataContext] = useState("");
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [balancesContextKey, setBalancesContextKey] = useState("");
  const [balancesBusy, setBalancesBusy] = useState(false);
  const [balancesError, setBalancesError] = useState(false);
  const [calendarErrors, setCalendarErrors] = useState<string[]>([]);
  const [calendarDataContext, setCalendarDataContext] = useState("");

  const calSeqRef = useRef(0);
  const balSeqRef = useRef(0);
  const calendarDataContextRef = useRef("");

  const calendarContext = [
    organizationContextKey,
    selectionMode,
    selectedMembershipId,
    `${calMonth.year}-${calMonth.month}`,
    currentMembershipId ?? "",
    isEmployed ? "employed" : "not-employed",
    moduleContextKey,
    permissionContextKey,
    canViewAttendancePermission && selectedEmployee?.canViewAttendance
      ? "attendance"
      : "no-attendance",
    canViewLeavePermission && selectedEmployee?.canViewLeave ? "leave" : "no-leave",
  ].join("|");
  const calendarDataCurrent = calendarDataContext === calendarContext;
  const currentHolidayByDate =
    holidayDataContext === organizationContextKey ? holidayByDate : new Map<string, string>();
  const balancesContextKeyForView = [
    organizationContextKey,
    currentMembershipId ?? "",
    isEmployed ? "employed" : "not-employed",
    permissionContextKey,
    moduleContextKey,
    selectionMode,
    selectedMembershipId,
    canViewLeavePermission && selectedEmployee?.canViewLeave ? "leave" : "no-leave",
  ].join("|");
  const balancesCurrent = balancesContextKey === balancesContextKeyForView;
  const currentBalances = balancesCurrent ? balances : null;
  const currentBalancesBusy = balancesCurrent && balancesBusy;
  const currentBalancesError = balancesCurrent && balancesError;

  // Load org holiday calendars once
  useEffect(() => {
    if (trackerView !== "attendance") return;
    let cancelled = false;
    setHolidayByDate(new Map());
    setHolidayDataContext(organizationContextKey);
    void api<{ success: true; data: HolidayCalendarRow[] }>(
      "/api/org/holiday-calendars?includeHolidays=true",
    )
      .then((res) => {
        if (cancelled) return;
        const map = new Map<string, string>();
        for (const cal of res.data ?? []) {
          if (cal.status && cal.status !== "active") continue;
          for (const h of cal.holidays ?? []) {
            if (h.date) map.set(h.date.slice(0, 10), h.name || "Holiday");
          }
        }
        setHolidayByDate(map);
        setHolidayDataContext(organizationContextKey);
      })
      .catch(() => {
        if (!cancelled) {
          setHolidayByDate(new Map());
          setHolidayDataContext(organizationContextKey);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [organizationContextKey, trackerView]);

  // Load each calendar source independently and keep results tied to their context.
  const loadCalendarData = useCallback(async () => {
    const seq = ++calSeqRef.current;
    if (trackerView !== "attendance") {
      calSeqRef.current += 1;
      setCalBusy(false);
      return;
    }
    if (selectionMode !== "employee" || !selectedMembershipId || !selectedEmployee) {
      calendarDataContextRef.current = "";
      setCalendarDataContext("");
      setCalRecords([]);
      setLeaveRequests([]);
      setCalendarErrors([]);
      setCalBusy(false);
      return;
    }
    const context = calendarContext;
    if (calendarDataContextRef.current !== context) {
      calendarDataContextRef.current = context;
      setCalendarDataContext(context);
      setCalRecords([]);
      setLeaveRequests([]);
      setCalendarErrors([]);
    }
    setCalBusy(true);
    const from = `${calMonth.year}-${pad2(calMonth.month + 1)}-01`;
    const lastDay = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
    const to = `${calMonth.year}-${pad2(calMonth.month + 1)}-${pad2(lastDay)}`;

    const [attendanceResult, leaveResult] = await Promise.all([
      canViewAttendancePermission && selectedEmployee.canViewAttendance
        ? api<{ success: true; data: CalendarAttendanceRecord[] }>(
            `/api/org/attendance?membershipId=${encodeURIComponent(selectedMembershipId)}&from=${from}&to=${to}&perPage=100`,
          )
            .then((response) => ({ data: response.data ?? [], error: null as unknown }))
            .catch((error: unknown) => ({ data: [] as CalendarAttendanceRecord[], error }))
        : Promise.resolve({ data: [] as CalendarAttendanceRecord[], error: null }),
      canViewLeavePermission && selectedEmployee.canViewLeave
        ? api<{ success: true; data: CalendarLeaveRequest[] }>(
            `/api/org/leave/requests?membershipId=${encodeURIComponent(selectedMembershipId)}&from=${from}&to=${to}&status=approved&limit=1000`,
          )
            .then((response) => ({ data: response.data ?? [], error: null as unknown }))
            .catch((error: unknown) => ({ data: [] as CalendarLeaveRequest[], error }))
        : Promise.resolve({ data: [] as CalendarLeaveRequest[], error: null }),
    ]);
    if (seq !== calSeqRef.current) return;
    setCalRecords(attendanceResult.data);
    setLeaveRequests(
      leaveResult.data.filter((request) => request.membershipId === selectedMembershipId),
    );
    const errorMessage = (source: string, error: unknown) => {
      if (!error) return null;
      if (error instanceof ApiError && error.status === 403) {
        return `${source} access changed. Refresh the employee selection to continue.`;
      }
      return error instanceof Error ? `${source}: ${error.message}` : `Could not load ${source}.`;
    };
    setCalendarErrors(
      [
        errorMessage("Attendance calendar", attendanceResult.error),
        errorMessage("Leave calendar", leaveResult.error),
      ].filter((message): message is string => Boolean(message)),
    );
    setCalendarDataContext(context);
    setCalBusy(false);
  }, [
    selectionMode,
    selectedMembershipId,
    selectedEmployee,
    calMonth,
    calendarContext,
    canViewAttendancePermission,
    canViewLeavePermission,
    trackerView,
  ]);

  useEffect(() => {
    if (trackerView !== "attendance") {
      balSeqRef.current += 1;
      setBalancesBusy(false);
      return;
    }
    void loadCalendarData();
    return () => {
      calSeqRef.current += 1;
    };
  }, [loadCalendarData, refreshSignal]);

  // Load leave balances when selected employee changes
  useEffect(() => {
    if (
      selectionMode !== "employee" ||
      !selectedMembershipId ||
      !canViewLeavePermission ||
      !selectedEmployee?.canViewLeave
    ) {
      balSeqRef.current += 1;
      setBalancesContextKey(balancesContextKeyForView);
      setBalances(null);
      setBalancesError(false);
      setBalancesBusy(false);
      return;
    }
    const seq = ++balSeqRef.current;
    setBalancesContextKey(balancesContextKeyForView);
    setBalances(null);
    setBalancesBusy(true);
    setBalancesError(false);
    void api<{ success: true; data: LeaveBalance[] }>(
      `/api/org/leave/balances?membershipId=${encodeURIComponent(selectedMembershipId)}`,
    )
      .then((res) => {
        if (seq !== balSeqRef.current) return;
        setBalances(res.data ?? []);
      })
      .catch(() => {
        if (seq !== balSeqRef.current) return;
        setBalances([]);
        setBalancesError(true);
      })
      .finally(() => {
        if (seq === balSeqRef.current) setBalancesBusy(false);
      });
  }, [
    selectionMode,
    selectedMembershipId,
    selectedEmployee?.canViewLeave,
    canViewLeavePermission,
    refreshSignal,
    balancesContextKeyForView,
    trackerView,
  ]);

  // Close date details on Escape or outside click
  useEffect(() => {
    if (!detailsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isDetailsTopLayer()) {
        setDetailsOpen(false);
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const elementTarget = target instanceof Element ? target : null;
      if (
        isDetailsTopLayer() &&
        detailsPopupRef.current &&
        !detailsPopupRef.current.contains(target) &&
        !(elementTarget && elementTarget.closest(".att-cal-cell"))
      ) {
        setDetailsOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onMouseDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onMouseDown);
    };
  }, [detailsOpen, isDetailsTopLayer]);

  const recordsByDate = useMemo(() => {
    const map = new Map<string, CalendarAttendanceRecord>();
    for (const row of calendarDataCurrent ? calRecords : []) {
      if (row.workDate) map.set(row.workDate.slice(0, 10), row);
    }
    return map;
  }, [calRecords, calendarDataCurrent]);

  return (
    <div className="org-stack org-stack-compact">
      <div
        className={`card unified-tracker-header${canViewAttendance && canViewLeave ? " has-view-toggle" : ""}`}
      >
        <div className="unified-tracker-header-employee">
          <label className="unified-tracker-header-label">
            <span className="field-label">Employee</span>
            <TrackerEmployeeSelect
              value={selectionMode === "all" ? "" : selectedMembershipId}
              selected={selectedCandidate}
              tracker={trackerView}
              contextKey={rosterContextKey}
              onChange={(nextId, employee) => {
                setDetailsOpen(false);
                if (!nextId) {
                  setSelectionMode("all");
                  setSelectedMembershipId("");
                  setSelectedEmployeeState(null);
                  setBalances(null);
                } else {
                  setSelectionMode("employee");
                  setSelectedMembershipId(nextId);
                  if (employee)
                    setSelectedEmployeeState({
                      key: `${rosterContextKey}|${nextId}`,
                      validatedFor: null,
                      employee,
                    });
                  setBalances(null);
                }
              }}
            />
          </label>
          {selectionMode === "employee" && !selectedEmployee ? (
            <p
              className="field-error unified-tracker-roster-message"
              role={selectedEligibilityError ? "alert" : "status"}
            >
              {selectedEligibilityError ? (
                <>
                  Could not verify this employee’s access.{" "}
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => setSelectedEligibilityRetry((value) => value + 1)}
                  >
                    Retry
                  </button>
                </>
              ) : (
                "Checking employee access…"
              )}
            </p>
          ) : null}
        </div>

        {canViewAttendance && canViewLeave ? (
          <div className="unified-tracker-header-view-toggle">
            <span className="field-label">Tracker</span>
            <div
              className="la-subnav unified-tracker-header-toggle"
              role="tablist"
              aria-label="Attendance and Leave tracker view"
            >
              {(
                [
                  ["attendance", "Attendance Tracker"],
                  ["leave", "Leave Tracker"],
                ] as const
              ).map(([view, label]) => (
                <button
                  key={view}
                  type="button"
                  role="tab"
                  aria-selected={trackerView === view}
                  className={`la-subnav-btn${trackerView === view ? " is-active" : ""}`}
                  onClick={() => {
                    if (view === trackerView) return;
                    onTrackerViewChange?.(view);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <div className="unified-tracker-header-viewing">
          <div className="muted unified-tracker-header-label-text">Viewing</div>
          <div className="unified-tracker-header-view-mode">
            {trackerView === "attendance"
              ? selectionMode === "all"
                ? "Organization-wide attendance"
                : "Individual attendance"
              : selectionMode === "all" || !selectedEmployee
                ? "Organization-wide leave"
                : "Individual leave"}
          </div>
          <div className="muted unified-tracker-header-month">
            {new Date(calMonth.year, calMonth.month, 1).toLocaleString("en-US", {
              month: "long",
              year: "numeric",
            })}
          </div>
        </div>
      </div>

      <div
        hidden={
          trackerView !== "attendance" ||
          (selectionMode === "employee" && !selectedEmployee?.canViewAttendance)
        }
      >
        {trackerView === "attendance" && calendarDataCurrent && calendarErrors.length ? (
          <div className="callout" role="alert">
            {calendarErrors.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        ) : null}

        <>
          {/* Middle Section: Calendar (Left) + Leave Balances (Right) */}
          <div className="unified-tracker-main-grid">
            <AttendanceCalendarCard
              calMonth={calMonth}
              onChangeMonth={(next) => {
                setDetailsOpen(false);
                setCalMonth(next);
              }}
              selectedDay={selectedDay}
              onSelectDay={(iso) => {
                setSelectedDay(iso);
                if (selectionMode === "all") {
                  setSelectedDateVersion((v) => v + 1);
                } else {
                  setDetailsOpen(true);
                }
              }}
              todayKey={todayKey}
              recordsByDate={recordsByDate}
              holidayByDate={currentHolidayByDate}
              leaveRequests={calendarDataCurrent ? leaveRequests : []}
              busy={calBusy || (selectionMode === "employee" && !calendarDataCurrent)}
              neutralMode={selectionMode === "all"}
            />
            <div className="unified-leave-balance-column">
              <div className="card unified-leave-balance-card">
                <div className="unified-leave-balance-heading">
                  <h2>Leaves Available</h2>
                  {currentBalancesBusy ? (
                    <span className="muted unified-leave-balance-loading">Loading…</span>
                  ) : null}
                </div>

                {selectionMode === "all" ? (
                  <div className="unified-leave-empty">
                    <Users size={28} className="unified-tracker-empty-icon" aria-hidden />
                    <p className="muted">
                      Select an employee to view their available leave balances.
                    </p>
                  </div>
                ) : !canViewLeavePermission ||
                  (selectedEmployee && !selectedEmployee.canViewLeave) ? (
                  <p className="muted">Leave balances are not available in your access scope.</p>
                ) : currentBalancesError ? (
                  <p className="muted">Unable to load leave balances.</p>
                ) : currentBalances === null ? (
                  <p className="muted">Loading leave balances…</p>
                ) : currentBalances.length === 0 ? (
                  <p className="muted">No leave balances assigned for this employee.</p>
                ) : (
                  <div className="table-scroll unified-leave-balance-scroll">
                    <table className="data-table unified-leave-table">
                      <thead>
                        <tr>
                          <th>Leave Type</th>
                          <th className="unified-leave-number-cell">Allocated</th>
                          <th className="unified-leave-number-cell">Used</th>
                          <th className="unified-leave-number-cell">Remaining</th>
                        </tr>
                      </thead>
                      <tbody>
                        {currentBalances.map((b) => (
                          <tr key={b.leaveTypeId}>
                            <td className="unified-leave-type-cell">{b.leaveTypeName}</td>
                            <td className="unified-leave-number-cell">
                              {b.entitlement ?? b.annualAllowance ?? "0"}
                            </td>
                            <td className="unified-leave-number-cell">{b.used ?? "0"}</td>
                            <td className="unified-leave-number-cell">
                              <strong>{b.available ?? b.balance ?? "0"}</strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="unified-leave-mobile-list">
                      {currentBalances.map((b) => (
                        <div key={b.leaveTypeId} className="unified-leave-mobile-item">
                          <div className="unified-leave-mobile-title">{b.leaveTypeName}</div>
                          <div className="unified-leave-mobile-values">
                            <span>
                              <span className="muted">Allocated: </span>
                              {b.entitlement ?? b.annualAllowance ?? "0"}
                            </span>
                            <span>
                              <span className="muted">Used: </span>
                              {b.used ?? "0"}
                            </span>
                            <span>
                              <span className="muted">Remaining: </span>
                              <strong>{b.available ?? b.balance ?? "0"}</strong>
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {selectionMode === "employee" &&
              selectedMembershipId &&
              selectedEmployee?.canViewAttendance &&
              canViewAttendancePermission ? (
                <AverageWorkingHoursCard
                  membershipId={selectedMembershipId}
                  year={calMonth.year}
                  month={calMonth.month}
                  showShiftWarning
                  refreshKey={refreshSignal}
                />
              ) : null}

              {selectionMode === "employee" && detailsOpen && selectedDay
                ? (() => {
                    const dayRecord = recordsByDate.get(selectedDay);
                    const dayHoliday = currentHolidayByDate.get(selectedDay) ?? "";
                    const dayLeave = leaveOnDay(
                      calendarDataCurrent ? leaveRequests : [],
                      selectedDay,
                    );
                    const dayFacts = eventsForDay(dayRecord, dayHoliday, dayLeave);
                    const checkIn = dayRecord?.checkIn ?? dayRecord?.checkInAt;
                    const checkOut = dayRecord?.checkOut ?? dayRecord?.checkOutAt;

                    return (
                      <div
                        ref={detailsPopupRef}
                        role="dialog"
                        aria-label={`Details for ${formatDisplayDate(selectedDay)}`}
                        className="card unified-date-popup"
                      >
                        <div className="unified-date-popup-header">
                          <strong>{formatDisplayDate(selectedDay)}</strong>
                          <div className="unified-date-popup-actions">
                            {onRecordLeave && selectedEmployee?.canViewLeave ? (
                              <button
                                type="button"
                                className="btn-secondary unified-date-popup-edit"
                                onClick={() => {
                                  setDetailsOpen(false);
                                  onRecordLeave({
                                    membershipId: selectedMembershipId,
                                    label: personLabel(selectedEmployee),
                                    date: selectedDay,
                                  });
                                }}
                              >
                                <Pencil size={13} aria-hidden />
                                Edit
                              </button>
                            ) : null}
                            <button
                              type="button"
                              aria-label="Close date details"
                              onClick={() => setDetailsOpen(false)}
                              className="unified-date-popup-close"
                            >
                              <X size={16} aria-hidden />
                            </button>
                          </div>
                        </div>

                        <div className="unified-date-popup-content">
                          <div>
                            <div className="muted unified-date-popup-label">Attendance status</div>
                            <span className="badge">
                              {dayFacts.events.length > 0
                                ? dayFacts.events.map((e) => e.value || e.label).join(" · ")
                                : "No Record"}
                            </span>
                          </div>

                          {dayRecord ? (
                            <div className="unified-date-popup-facts">
                              <div>
                                <div className="muted unified-date-popup-label">Check-in</div>
                                <div>{formatTime(checkIn)}</div>
                              </div>
                              <div>
                                <div className="muted unified-date-popup-label">Check-out</div>
                                <div>{formatTime(checkOut)}</div>
                              </div>
                              <div>
                                <div className="muted unified-date-popup-label">Total hours</div>
                                <div>{formatDuration(dayRecord.workedMinutes)}</div>
                              </div>
                            </div>
                          ) : null}

                          {dayLeave?.reason ? (
                            <div>
                              <div className="muted unified-date-popup-label is-reason">Reason</div>
                              <div>{dayLeave.reason}</div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })()
                : null}
            </div>
          </div>

          {/* Bottom Section: Attendance History directly below the calendar */}
          <OrgAttendancePage
            key={selectionMode}
            permissions={
              selectionMode === "employee" &&
              !(canViewAttendancePermission && selectedEmployee?.canViewAttendance)
                ? permissions.filter((permission) => permission !== "attendance.view")
                : permissions
            }
            isEmployed={isEmployed}
            initialTab="team"
            opsOnly
            hideSectionTabs
            modules={modules}
            organizationContextKey={organizationContextKey}
            selectedMembershipId={
              selectionMode === "employee" &&
              canViewAttendancePermission &&
              selectedEmployee?.canViewAttendance
                ? selectedMembershipId
                : undefined
            }
            selectedMonth={selectionMode === "employee" ? calMonth : undefined}
            selectedDate={selectionMode === "all" ? selectedDay : undefined}
            selectedDateVersion={selectionMode === "all" ? selectedDateVersion : undefined}
            refreshSignal={refreshSignal}
            enabled={
              trackerView === "attendance" &&
              (selectionMode === "all" || Boolean(selectedEmployee?.canViewAttendance))
            }
          />
        </>
      </div>
      {canViewLeave ? (
        <div
          hidden={
            trackerView !== "leave" ||
            (selectionMode === "employee" && !selectedEmployee?.canViewLeave)
          }
        >
          <OrgLeaveTrackerPage
            enabled={
              trackerView === "leave" &&
              (selectionMode === "all" || Boolean(selectedEmployee?.canViewLeave))
            }
            membershipId={
              selectionMode === "employee" && selectedEmployee?.canViewLeave
                ? selectedMembershipId
                : undefined
            }
            organizationContextKey={organizationContextKey}
            authorizationContextKey={rosterContextKey}
            refreshSignal={refreshSignal}
            canApprove={permissions.includes("leave.approve")}
            canExport={permissions.includes("leave.export")}
            canRecord={permissions.includes("leave.edit") || permissions.includes("leave.approve")}
            onAdjustBalance={
              canAdjustLeaveBalance
                ? () =>
                    onAdjustLeaveBalance?.(
                      selectionMode === "employee" && selectedEmployee?.canViewLeave
                        ? {
                            membershipId: selectedMembershipId,
                            label: personLabel(selectedEmployee),
                          }
                        : null,
                    )
                : undefined
            }
          />
        </div>
      ) : null}
    </div>
  );
}
