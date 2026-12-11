import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Info, Pencil, Users, X } from "lucide-react";
import { api } from "../lib/api";
import type { LeaveBalance, PeopleDirectory, PersonSummary } from "../lib/types";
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
import OrgAttendancePage from "./OrgAttendancePage";

const personLabel = (person: PersonSummary) => {
  const name = [person.firstName, person.lastName].filter(Boolean).join(" ") || person.email;
  return person.employeeNumber ? `${name} (${person.employeeNumber})` : name;
};

const MAX_DIRECTORY_PAGES = 20;
const ALL_EMPLOYEES_VALUE = "__ALL__";

const employeesPage = (page: number) =>
  api<{ success: true; data: PeopleDirectory }>(
    `/api/org/employees?roster=onboarded&perPage=100&page=${page}&sortBy=name&sortOrder=asc`,
  );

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
  modules,
  onRecordLeave,
}: {
  permissions: string[];
  isEmployed?: boolean;
  currentMembershipId?: string;
  modules?: ReadonlyArray<{ id: string; enabled?: boolean }>;
  onRecordLeave?: (context: { membershipId: string; label: string; date: string }) => void;
}) {
  const todayKey = useMemo(() => formatTodayIso(), []);
  const [calMonth, setCalMonth] = useState<{ year: number; month: number }>(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [selectedDay, setSelectedDay] = useState<string>(todayKey);
  const [selectedDateVersion, setSelectedDateVersion] = useState(0);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsPopupRef = useRef<HTMLDivElement | null>(null);

  const [employees, setEmployees] = useState<PersonSummary[] | null>(null);
  const [selectionMode, setSelectionMode] = useState<"all" | "employee">("all");
  const [selectedMembershipId, setSelectedMembershipId] = useState<string>("");

  // Sync if parent explicitly passes a membershipId or entity switches
  useEffect(() => {
    setDetailsOpen(false);
    setSelectionMode("all");
    setSelectedMembershipId("");
  }, [isEmployed, currentMembershipId]);

  // Load onboarded employees for the active entity
  useEffect(() => {
    let cancelled = false;
    const loadEmployees = async () => {
      const first = await employeesPage(1);
      if (cancelled) return;
      const totalPages = Math.min(first.data.pagination?.totalPages ?? 1, MAX_DIRECTORY_PAGES);
      const rest = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, index) => employeesPage(index + 2)),
      );
      if (cancelled) return;
      setEmployees([first, ...rest].flatMap((body) => body.data.members));
    };
    void loadEmployees().catch(() => {
      if (!cancelled) setEmployees([]);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const employeeOptions = useMemo(
    () => [
      { value: ALL_EMPLOYEES_VALUE, label: "All Employees" },
      ...(employees ?? []).map((emp) => ({
        value: emp.membershipId ?? emp.id,
        label: personLabel(emp),
      })),
    ],
    [employees],
  );

  const selectedEmployee = useMemo(
    () =>
      (employees ?? []).find((emp) => (emp.membershipId ?? emp.id) === selectedMembershipId) ??
      null,
    [employees, selectedMembershipId],
  );

  // Calendar, Leave Balances, and Holidays state
  const [calBusy, setCalBusy] = useState(false);
  const [calRecords, setCalRecords] = useState<CalendarAttendanceRecord[]>([]);
  const [leaveRequests, setLeaveRequests] = useState<CalendarLeaveRequest[]>([]);
  const [holidayByDate, setHolidayByDate] = useState<Map<string, string>>(() => new Map());
  const [balances, setBalances] = useState<LeaveBalance[] | null>(null);
  const [balancesBusy, setBalancesBusy] = useState(false);
  const [balancesError, setBalancesError] = useState(false);

  const calSeqRef = useRef(0);
  const balSeqRef = useRef(0);

  // Load org holiday calendars once
  useEffect(() => {
    let cancelled = false;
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
      })
      .catch(() => {
        if (!cancelled) setHolidayByDate(new Map());
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load calendar attendance + leave requests only in individual employee mode
  const loadCalendarData = useCallback(async () => {
    if (selectionMode !== "employee" || !selectedMembershipId) {
      setCalRecords([]);
      setLeaveRequests([]);
      return;
    }
    const seq = ++calSeqRef.current;
    setCalBusy(true);
    const from = `${calMonth.year}-${pad2(calMonth.month + 1)}-01`;
    const lastDay = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
    const to = `${calMonth.year}-${pad2(calMonth.month + 1)}-${pad2(lastDay)}`;

    try {
      const [attRes, leaveRes] = await Promise.all([
        api<{ success: true; data: CalendarAttendanceRecord[] }>(
          `/api/org/attendance?membershipId=${encodeURIComponent(selectedMembershipId)}&from=${from}&to=${to}&perPage=100`,
        ),
        api<{ success: true; data: CalendarLeaveRequest[] }>(
          `/api/org/leave/requests?from=${from}&to=${to}&limit=200`,
        ).catch(() => ({ success: true as const, data: [] as CalendarLeaveRequest[] })),
      ]);
      if (seq !== calSeqRef.current) return;
      setCalRecords(attRes.data ?? []);
      setLeaveRequests(
        (leaveRes.data ?? []).filter(
          (r) => !r.membershipId || r.membershipId === selectedMembershipId,
        ),
      );
    } finally {
      if (seq === calSeqRef.current) setCalBusy(false);
    }
  }, [selectionMode, selectedMembershipId, calMonth]);

  useEffect(() => {
    void loadCalendarData();
  }, [loadCalendarData]);

  // Load leave balances when selected employee changes
  useEffect(() => {
    if (selectionMode !== "employee" || !selectedMembershipId) {
      setBalances(null);
      setBalancesError(false);
      return;
    }
    const seq = ++balSeqRef.current;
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
  }, [selectionMode, selectedMembershipId]);

  // Close date details on Escape or outside click
  useEffect(() => {
    if (!detailsOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetailsOpen(false);
    };
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        detailsPopupRef.current &&
        !detailsPopupRef.current.contains(target) &&
        !(target instanceof Element && target.closest(".att-cal-cell"))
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
  }, [detailsOpen]);

  const recordsByDate = useMemo(() => {
    const map = new Map<string, CalendarAttendanceRecord>();
    for (const row of calRecords) {
      if (row.workDate) map.set(row.workDate.slice(0, 10), row);
    }
    return map;
  }, [calRecords]);

  return (
    <div className="org-stack org-stack-compact">
      {/* Top Section: Employee Search & Selected Employee Info */}
      <div
        className="card"
        style={{
          padding: "1rem",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "1rem",
        }}
      >
        <div style={{ minWidth: "260px", flex: "1 1 300px", maxWidth: "420px" }}>
          <label style={{ display: "block" }}>
            <span className="field-label" style={{ marginBottom: "0.35rem", display: "block" }}>
              Employee
            </span>
            <Select
              value={selectionMode === "all" ? ALL_EMPLOYEES_VALUE : selectedMembershipId}
              onChange={(nextId) => {
                setDetailsOpen(false);
                if (nextId === ALL_EMPLOYEES_VALUE) {
                  setSelectionMode("all");
                  setSelectedMembershipId("");
                } else {
                  setSelectionMode("employee");
                  setSelectedMembershipId(nextId);
                }
              }}
              options={employeeOptions}
              placeholder={employees === null ? "Loading employees…" : "Search and select employee"}
              disabled={employees === null && employeeOptions.length === 0}
              searchable
              aria-label="Select employee"
            />
          </label>
        </div>

        <div style={{ textAlign: "right", marginLeft: "auto" }}>
          <div className="muted" style={{ fontSize: "0.75rem", fontWeight: 600 }}>
            Viewing
          </div>
          <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>
            {selectionMode === "all" ? "Organization-wide attendance" : "Individual attendance"}
          </div>
          <div className="muted" style={{ fontSize: "0.82rem" }}>
            {new Date(calMonth.year, calMonth.month, 1).toLocaleString("en-US", {
              month: "long",
              year: "numeric",
            })}
          </div>
        </div>
      </div>

      {/* Non-employee Admin/SuperAdmin informational state */}
      {selectionMode === "employee" && !selectedMembershipId ? (
        <div
          className="callout"
          role="status"
          style={{ display: "flex", gap: "0.75rem", alignItems: "flex-start" }}
        >
          <Info size={18} style={{ flexShrink: 0, marginTop: "2px" }} aria-hidden />
          <div>
            <strong>No employee selected</strong>
            <p style={{ margin: "0.25rem 0 0" }}>
              {isEmployed === false
                ? "Your personal leave and attendance records are unavailable because you have administrative access to this entity but are not registered as an employee here. Select an employee to view their records."
                : "Select an employee above to view their calendar, leave balances, and attendance history."}
            </p>
          </div>
        </div>
      ) : (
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
              holidayByDate={holidayByDate}
              leaveRequests={leaveRequests}
              busy={calBusy}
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
                  {balancesBusy ? (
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
                ) : balancesError ? (
                  <p className="muted">Unable to load leave balances.</p>
                ) : balances === null ? (
                  <p className="muted">Loading leave balances…</p>
                ) : balances.length === 0 ? (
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
                        {balances.map((b) => (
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
                      {balances.map((b) => (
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
                    const dayHoliday = holidayByDate.get(selectedDay) ?? "";
                    const dayLeave = leaveOnDay(leaveRequests, selectedDay);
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
                            {onRecordLeave && selectedEmployee ? (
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
            permissions={permissions}
            isEmployed={isEmployed}
            initialTab="team"
            opsOnly
            hideSectionTabs
            modules={modules}
            selectedMembershipId={selectionMode === "employee" ? selectedMembershipId : undefined}
            selectedMonth={selectionMode === "employee" ? calMonth : undefined}
            selectedDate={selectionMode === "all" ? selectedDay : undefined}
            selectedDateVersion={selectionMode === "all" ? selectedDateVersion : undefined}
          />
        </>
      )}
    </div>
  );
}
