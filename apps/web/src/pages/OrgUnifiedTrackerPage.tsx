import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pencil, Users, X } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { attendanceModuleEnabled, leaveModuleEnabled } from "../lib/module-access";
import type { LeaveBalance } from "../lib/types";
import { useModalLayer } from "../ui/modal-layer";
import { isValidRosterPagination } from "../lib/adjust-balance-roster";
import { shouldClearTrackerEmployee } from "../lib/tracker-selection";
import AttendanceCalendarCard, {
  eventsForDay,
  formatDisplayDate,
  formatDuration,
  formatTime,
  leaveOnDay,
  type CalendarAttendanceRecord,
  type CalendarLeaveRequest,
} from "../ui/AttendanceCalendarCard";
import Select from "../ui/Select";
import OrgLeaveTrackerPage from "./OrgLeaveTrackerPage";
import type { OrgTrackerView } from "../lib/org-tracker-routing";
import OrgAttendancePage from "./OrgAttendancePage";

const ALL_EMPLOYEES_VALUE = "__ALL__";

type TrackerEmployee = {
  membershipId: string;
  firstName: string | null;
  lastName: string | null;
  employeeNumber: string | null;
  canViewAttendance: boolean;
  canViewLeave: boolean;
};

type TrackerRosterPage = {
  success: true;
  data: {
    members: TrackerEmployee[];
    pagination: { page: number; perPage: number; total: number; totalPages: number };
  };
};

const employeesPage = (page: number) =>
  api<TrackerRosterPage>(`/api/org/tracker/employees?page=${page}&perPage=100`);

const personLabel = (person: TrackerEmployee) => {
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

  const [employees, setEmployees] = useState<TrackerEmployee[] | null>(null);
  const [employeesContextKey, setEmployeesContextKey] = useState("");
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [selectionMode, setSelectionMode] = useState<"all" | "employee">("all");
  const [selectedMembershipId, setSelectedMembershipId] = useState<string>("");
  const rosterSeqRef = useRef(0);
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
  ].join("|");
  const currentEmployees = employeesContextKey === rosterContextKey ? employees : null;
  const currentRosterError = employeesContextKey === rosterContextKey ? rosterError : null;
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
  }, [isEmployed, currentMembershipId, organizationContextKey]);

  useEffect(() => {
    if (trackerView !== "attendance") setDetailsOpen(false);
  }, [trackerView, organizationContextKey]);

  useEffect(() => {
    if (recordLeaveOpen) setDetailsOpen(false);
  }, [recordLeaveOpen]);

  // Load the authorized tracker roster for the active entity.
  useEffect(() => {
    const seq = ++rosterSeqRef.current;
    let cancelled = false;
    setEmployeesContextKey(rosterContextKey);
    setEmployees(null);
    setRosterError(null);
    const loadEmployees = async () => {
      const first = await employeesPage(1);
      if (!isValidRosterPagination(first.data.pagination, 1)) {
        throw new Error("Invalid tracker employee roster response.");
      }
      const pages = [first.data.members];
      const totalPages = first.data.pagination.totalPages;
      const loadPageBatch = async (start: number): Promise<void> => {
        if (start > totalPages || cancelled || seq !== rosterSeqRef.current) return;
        const batch = await Promise.all(
          Array.from({ length: Math.min(8, totalPages - start + 1) }, (_, index) =>
            employeesPage(start + index),
          ),
        );
        batch.forEach((body, index) => {
          const expectedPage = start + index;
          if (
            !isValidRosterPagination(body.data.pagination, expectedPage) ||
            body.data.pagination.perPage !== first.data.pagination.perPage ||
            body.data.pagination.total !== first.data.pagination.total ||
            body.data.pagination.totalPages !== totalPages
          ) {
            throw new Error("Tracker employee roster changed while loading.");
          }
        });
        pages.push(...batch.map((body) => body.data.members));
        if (cancelled || seq !== rosterSeqRef.current) return;
        await loadPageBatch(start + batch.length);
      };
      await loadPageBatch(2);
      if (cancelled || seq !== rosterSeqRef.current) return;
      if (pages.flat().length !== first.data.pagination.total) {
        throw new Error("Tracker employee roster was incomplete.");
      }
      setEmployees(pages.flat());
    };
    void loadEmployees().catch((err: unknown) => {
      if (cancelled || seq !== rosterSeqRef.current) return;
      setEmployees([]);
      setRosterError(
        err instanceof ApiError && err.status === 403
          ? "You do not have access to the tracker employee roster. All Employees remains available."
          : "Could not load employees. All Employees remains available; try again later.",
      );
    });
    return () => {
      cancelled = true;
      if (seq === rosterSeqRef.current) rosterSeqRef.current += 1;
    };
  }, [rosterContextKey]);

  const employeeOptions = useMemo(
    () => [
      { value: ALL_EMPLOYEES_VALUE, label: "All Employees" },
      ...(currentEmployees ?? [])
        .filter((emp) => (trackerView === "attendance" ? emp.canViewAttendance : emp.canViewLeave))
        .map((emp) => ({
          value: emp.membershipId,
          label: personLabel(emp),
        })),
    ],
    [currentEmployees, trackerView],
  );

  const selectedEmployee = useMemo(
    () =>
      (currentEmployees ?? []).find(
        (emp) =>
          emp.membershipId === selectedMembershipId &&
          (trackerView === "attendance" ? emp.canViewAttendance : emp.canViewLeave),
      ) ?? null,
    [currentEmployees, selectedMembershipId, trackerView],
  );

  useEffect(() => {
    if (
      currentEmployees === null ||
      currentRosterError ||
      selectionMode !== "employee" ||
      !selectedMembershipId
    ) {
      return;
    }
    if (
      currentEmployees.some(
        (employee) =>
          employee.membershipId === selectedMembershipId &&
          (trackerView === "attendance" ? employee.canViewAttendance : employee.canViewLeave),
      )
    )
      return;
    setSelectionMode("all");
    setSelectedMembershipId("");
    setDetailsOpen(false);
    showError("The selected employee is no longer available in your tracker access scope.");
  }, [
    currentEmployees,
    currentRosterError,
    selectionMode,
    selectedMembershipId,
    showError,
    trackerView,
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
            <Select
              value={
                selectionMode === "all" || !selectedEmployee
                  ? ALL_EMPLOYEES_VALUE
                  : selectedMembershipId
              }
              onChange={(nextId) => {
                setDetailsOpen(false);
                if (nextId === ALL_EMPLOYEES_VALUE) {
                  setSelectionMode("all");
                  setSelectedMembershipId("");
                  setBalances(null);
                } else {
                  setSelectionMode("employee");
                  setSelectedMembershipId(nextId);
                  setBalances(null);
                }
              }}
              options={employeeOptions}
              placeholder={
                currentEmployees === null ? "Loading employees…" : "Search and select employee"
              }
              searchable
              aria-label="Select employee"
            />
          </label>
          {currentRosterError ? (
            <p className="field-error unified-tracker-roster-message" role="alert">
              {currentRosterError}
            </p>
          ) : currentEmployees?.length === 0 ? (
            <p className="muted unified-tracker-roster-message">
              No employees are available in your tracker access scope.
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
                    if (
                      selectionMode === "employee" &&
                      shouldClearTrackerEmployee({
                        roster: currentRosterError
                          ? { status: "error" as const }
                          : currentEmployees === null
                            ? { status: "loading" as const }
                            : { status: "ready" as const, employees: currentEmployees },
                        selectedId: selectedMembershipId,
                        getId: (employee) => employee.membershipId,
                        destinationAllows: (employee) =>
                          view === "attendance"
                            ? employee.canViewAttendance
                            : employee.canViewLeave,
                      })
                    ) {
                      setSelectionMode("all");
                      setSelectedMembershipId("");
                      setDetailsOpen(false);
                    }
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

      <div hidden={trackerView !== "attendance"}>
        {trackerView === "attendance" && calendarDataCurrent && calendarErrors.length ? (
          <div className="callout" role="alert">
            {calendarErrors.map((message) => (
              <p key={message}>{message}</p>
            ))}
          </div>
        ) : null}

        <>
          {/* Middle Section: Calendar (Left) + Leave Balances (Right) */}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(min(320px, 100%), 1fr))",
              gap: "1rem",
              alignItems: "stretch",
            }}
          >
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
            <div
              style={{
                position: "relative",
                display: "flex",
                flexDirection: "column",
                minHeight: 0,
              }}
            >
              <div
                className="card"
                style={{
                  padding: "1rem",
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  minHeight: 0,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: "0.75rem",
                    flexShrink: 0,
                  }}
                >
                  <h2 style={{ fontSize: "1rem", margin: 0 }}>Leaves Available</h2>
                  {currentBalancesBusy ? (
                    <span className="muted" style={{ fontSize: "0.8rem" }}>
                      Loading…
                    </span>
                  ) : null}
                </div>

                {selectionMode === "all" ? (
                  <div
                    style={{
                      flex: 1,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      justifyContent: "center",
                      textAlign: "center",
                      gap: "0.6rem",
                      padding: "1.5rem 1rem",
                    }}
                  >
                    <Users size={28} style={{ color: "#94a3b8" }} aria-hidden />
                    <p className="muted" style={{ margin: 0 }}>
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
                  <div
                    className="table-scroll"
                    style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "auto" }}
                  >
                    <table
                      className="data-table unified-leave-table"
                      style={{ width: "100%", minWidth: 0 }}
                    >
                      <thead>
                        <tr>
                          <th>Leave Type</th>
                          <th style={{ textAlign: "right", whiteSpace: "nowrap" }}>Allocated</th>
                          <th style={{ textAlign: "right", whiteSpace: "nowrap" }}>Used</th>
                          <th style={{ textAlign: "right", whiteSpace: "nowrap" }}>Remaining</th>
                        </tr>
                      </thead>
                      <tbody>
                        {currentBalances.map((b) => (
                          <tr key={b.leaveTypeId}>
                            <td style={{ overflowWrap: "break-word" }}>{b.leaveTypeName}</td>
                            <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                              {b.entitlement ?? b.annualAllowance ?? "0"}
                            </td>
                            <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                              {b.used ?? "0"}
                            </td>
                            <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                              <strong>{b.available ?? b.balance ?? "0"}</strong>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="unified-leave-mobile-list">
                      {currentBalances.map((b) => (
                        <div key={b.leaveTypeId} className="unified-leave-mobile-item">
                          <div style={{ fontWeight: 600, marginBottom: "0.25rem" }}>
                            {b.leaveTypeName}
                          </div>
                          <div
                            style={{
                              display: "flex",
                              flexWrap: "wrap",
                              gap: "0.5rem 1rem",
                              fontSize: "0.82rem",
                            }}
                          >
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
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "0.5rem",
                            paddingBottom: "0.5rem",
                            borderBottom: "1px solid var(--border-subtle, #e2e8f0)",
                            marginBottom: "0.75rem",
                          }}
                        >
                          <strong style={{ fontSize: "0.95rem" }}>
                            {formatDisplayDate(selectedDay)}
                          </strong>
                          <div
                            style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem" }}
                          >
                            {onRecordLeave && selectedEmployee?.canViewLeave ? (
                              <button
                                type="button"
                                className="btn-secondary"
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "0.3rem",
                                  padding: "0.25rem 0.6rem",
                                  fontSize: "0.8rem",
                                }}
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
                              style={{
                                background: "transparent",
                                border: "none",
                                cursor: "pointer",
                                padding: "0.2rem",
                                display: "inline-flex",
                                alignItems: "center",
                                color: "var(--text-muted, #64748b)",
                              }}
                            >
                              <X size={16} aria-hidden />
                            </button>
                          </div>
                        </div>

                        <div style={{ display: "grid", gap: "0.6rem", fontSize: "0.85rem" }}>
                          <div>
                            <div
                              className="muted"
                              style={{ fontSize: "0.75rem", marginBottom: "0.2rem" }}
                            >
                              Attendance status
                            </div>
                            <span className="badge">
                              {dayFacts.events.length > 0
                                ? dayFacts.events.map((e) => e.value || e.label).join(" · ")
                                : "No Record"}
                            </span>
                          </div>

                          {dayRecord ? (
                            <div
                              style={{
                                display: "grid",
                                gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                                gap: "0.5rem",
                              }}
                            >
                              <div>
                                <div className="muted" style={{ fontSize: "0.75rem" }}>
                                  Check-in
                                </div>
                                <div>{formatTime(checkIn)}</div>
                              </div>
                              <div>
                                <div className="muted" style={{ fontSize: "0.75rem" }}>
                                  Check-out
                                </div>
                                <div>{formatTime(checkOut)}</div>
                              </div>
                              <div>
                                <div className="muted" style={{ fontSize: "0.75rem" }}>
                                  Total hours
                                </div>
                                <div>{formatDuration(dayRecord.workedMinutes)}</div>
                              </div>
                            </div>
                          ) : null}

                          {dayLeave?.reason ? (
                            <div>
                              <div
                                className="muted"
                                style={{ fontSize: "0.75rem", marginBottom: "0.15rem" }}
                              >
                                Reason
                              </div>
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
            enabled={trackerView === "attendance"}
          />
        </>
      </div>
      {canViewLeave ? (
        <div hidden={trackerView !== "leave"}>
          <OrgLeaveTrackerPage
            enabled={trackerView === "leave"}
            membershipId={
              selectionMode === "employee" && selectedEmployee?.canViewLeave
                ? selectedMembershipId
                : undefined
            }
            organizationContextKey={organizationContextKey}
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
