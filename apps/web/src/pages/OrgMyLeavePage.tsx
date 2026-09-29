import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarDays, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { LeaveBalance, LeaveRequest, LeaveType } from "../lib/types";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import LoadingMark from "../ui/LoadingMark";

type HolidayRow = {
  id: string;
  name: string;
  date: string;
  holidayType: string;
  calendarName?: string;
};

type RequestForm = {
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  halfDay: "" | "am" | "pm";
  reason: string;
};

const emptyForm = (): RequestForm => ({
  leaveTypeId: "",
  startDate: "",
  endDate: "",
  halfDay: "",
  reason: "",
});

const todayIso = () => new Date().toISOString().slice(0, 10);

const formatShort = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
};

const statusClass = (status: string) => {
  if (status === "approved") return "is-approved";
  if (status === "pending") return "is-pending";
  if (status === "rejected") return "is-rejected";
  return "is-muted";
};

const balanceTone = (index: number) => {
  const tones = ["is-sky", "is-mint", "is-sand", "is-lilac"];
  return tones[index % tones.length]!;
};

const ringPercent = (used: string, allotted: number | null | undefined) => {
  const u = Number.parseFloat(used || "0");
  const a = allotted && allotted > 0 ? allotted : 0;
  if (!a) return 0;
  return Math.min(100, Math.round((u / a) * 100));
};

function OrgMyLeavePage({
  permissions,
  onOpenAttendance,
  initialApplyOpen,
  onClearInitialApply,
  isEmployed = true,
  embedded = false,
  focus = "all",
}: {
  permissions: string[];
  onOpenAttendance?: () => void;
  initialApplyOpen?: boolean;
  onClearInitialApply?: () => void;
  isEmployed?: boolean;
  /** When true, hide page chrome — parent (My attendance) owns the Attendance | Requests tabs. */
  embedded?: boolean;
  /** Sidebar panes show requests or balances on their own. */
  focus?: "all" | "requests" | "balance";
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const canCreate = isEmployed && permissions.includes("leave.create");
  const canViewTeam = permissions.includes("leave.view");
  const [loading, setLoading] = useState(true);
  const [calBusy, setCalBusy] = useState(false);
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [teamRequests, setTeamRequests] = useState<LeaveRequest[]>([]);
  const [holidays, setHolidays] = useState<HolidayRow[]>([]);
  const [filters, setFilters] = useState({
    status: "",
    leaveTypeId: "",
    from: `${new Date().getFullYear()}-01-01`,
    to: `${new Date().getFullYear()}-12-31`,
  });
  const [calMonth, setCalMonth] = useState(() => {
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() };
  });
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (initialApplyOpen) {
      setDrawerOpen(true);
      onClearInitialApply?.();
    }
  }, [initialApplyOpen, onClearInitialApply]);
  const [form, setForm] = useState<RequestForm>(emptyForm);
  const [saving, setSaving] = useState(false);
  const [pendingCancelId, setPendingCancelId] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [teamQuery, setTeamQuery] = useState("");

  const loadCore = useCallback(async () => {
    const historyParams = new URLSearchParams({ mine: "true" });
    if (filters.status) historyParams.set("status", filters.status);
    if (filters.leaveTypeId) historyParams.set("leaveTypeId", filters.leaveTypeId);
    if (filters.from) historyParams.set("from", filters.from);
    if (filters.to) historyParams.set("to", filters.to);

    const [balBody, typesBody, reqBody, holidayBody] = await Promise.all([
      api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances"),
      api<{ success: true; data: LeaveType[] }>("/api/org/policies/leave-types"),
      api<{ success: true; data: LeaveRequest[] }>(`/api/org/leave/requests?${historyParams}`),
      api<{
        success: true;
        data: Array<{
          name: string;
          holidays?: Array<{ id: string; name: string; date: string; holidayType: string }>;
        }>;
      }>("/api/org/holiday-calendars?includeHolidays=true").catch(() => ({
        success: true as const,
        data: [],
      })),
    ]);

    setBalances(balBody.data.filter((row) => row.status !== "inactive"));
    setLeaveTypes(typesBody.data.filter((row) => row.status === "active"));
    setRequests(reqBody.data);
    const flat: HolidayRow[] = [];
    for (const cal of holidayBody.data) {
      for (const h of cal.holidays ?? []) {
        flat.push({ ...h, calendarName: cal.name });
      }
    }
    flat.sort((a, b) => a.date.localeCompare(b.date));
    setHolidays(flat);
  }, [filters]);

  const loadTeamMonth = useCallback(async () => {
    if (!canViewTeam) {
      setTeamRequests([]);
      return;
    }
    const monthStart = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}-01`;
    const monthEnd = new Date(Date.UTC(calMonth.year, calMonth.month + 1, 0))
      .toISOString()
      .slice(0, 10);
    const teamBody = await api<{ success: true; data: LeaveRequest[] }>(
      `/api/org/leave/requests?from=${monthStart}&to=${monthEnd}&status=approved`,
    ).catch(() => ({ success: true as const, data: [] as LeaveRequest[] }));
    setTeamRequests(teamBody.data.filter((row) => row.membershipId));
  }, [canViewTeam, calMonth.month, calMonth.year]);

  useEffect(() => {
    setLoading(true);
    void loadCore()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load leave."))
      .finally(() => setLoading(false));
  }, [loadCore, showError]);

  useEffect(() => {
    setCalBusy(true);
    void loadTeamMonth()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load leave."))
      .finally(() => setCalBusy(false));
  }, [loadTeamMonth, showError]);

  const refresh = useCallback(async () => {
    await Promise.all([loadCore(), loadTeamMonth()]);
  }, [loadCore, loadTeamMonth]);

  const totalAvailable = useMemo(
    () =>
      balances.reduce(
        (sum, row) => sum + Number.parseFloat(row.available ?? row.balance ?? "0"),
        0,
      ),
    [balances],
  );

  const leaveUtilization = useMemo(() => {
    let entitlement = 0;
    let used = 0;
    let balance = 0;
    for (const row of balances) {
      const allotted = row.annualAllowance ?? Number.parseFloat(row.balance || "0");
      const usedVal = Number.parseFloat(row.used || "0");
      const avail = Number.parseFloat(row.available ?? row.balance ?? "0");
      entitlement += Number.isFinite(allotted) ? allotted : 0;
      used += Number.isFinite(usedVal) ? usedVal : 0;
      balance += Number.isFinite(avail) ? avail : 0;
    }
    const pct = entitlement > 0 ? Math.min(100, Math.round((used / entitlement) * 100)) : 0;
    return {
      entitlement: Math.round(entitlement),
      used: Math.round(used),
      balance: Math.round(balance),
      pct,
    };
  }, [balances]);

  const upcomingHolidays = useMemo(() => {
    const today = todayIso();
    return holidays.filter((h) => h.date >= today).slice(0, 6);
  }, [holidays]);

  const holidayDatesInMonth = useMemo(() => {
    const prefix = `${calMonth.year}-${String(calMonth.month + 1).padStart(2, "0")}`;
    return new Set(holidays.filter((h) => h.date.startsWith(prefix)).map((h) => h.date));
  }, [holidays, calMonth]);

  const filteredTeam = useMemo(() => {
    const q = teamQuery.trim().toLowerCase();
    if (!q) return teamRequests.slice(0, 12);
    return teamRequests
      .filter((row) => (row.membership?.name || "").toLowerCase().includes(q))
      .slice(0, 12);
  }, [teamQuery, teamRequests]);

  const selectedType = leaveTypes.find((t) => t.id === form.leaveTypeId);
  const selectedBalance = balances.find((b) => b.leaveTypeId === form.leaveTypeId);

  const openApply = () => {
    setForm(emptyForm());
    setDrawerOpen(true);
  };

  const submitRequest = async () => {
    if (!form.leaveTypeId || !form.startDate || !form.endDate) {
      showError("Leave type and dates are required.");
      return;
    }
    setSaving(true);
    try {
      const sameDay = form.startDate === form.endDate;
      await api("/api/org/leave/requests", {
        method: "POST",
        body: JSON.stringify({
          leaveTypeId: form.leaveTypeId,
          startDate: form.startDate,
          endDate: form.endDate,
          startHalfDay: sameDay && form.halfDay ? form.halfDay : null,
          endHalfDay: sameDay && form.halfDay ? form.halfDay : null,
          reason: form.reason.trim() || null,
        }),
      });
      showSuccess("Leave request submitted.");
      setDrawerOpen(false);
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not submit leave.");
    } finally {
      setSaving(false);
    }
  };

  const cancel = async () => {
    if (!pendingCancelId || cancelling) return;
    const id = pendingCancelId;
    setCancelling(true);
    try {
      await api(`/api/org/leave/requests/${id}/cancel`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      showSuccess("Leave request withdrawn.");
      setPendingCancelId(null);
      await refresh();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel leave.");
    } finally {
      setCancelling(false);
    }
  };

  const daysInMonth = new Date(calMonth.year, calMonth.month + 1, 0).getDate();
  const firstWeekday = new Date(calMonth.year, calMonth.month, 1).getDay();

  if (loading) {
    return <LoadingMark label="Loading leave" />;
  }

  const showBalances = focus !== "requests";
  const showRequests = focus !== "balance";
  const showExtras = focus === "all";
  const pageTitle = focus === "balance" ? "Leave Balance" : "Leave Requests";
  const pageLede =
    focus === "balance"
      ? "Days available across your leave types."
      : "Submit time off and track your leave requests.";

  return (
    <div className={`la-page${embedded ? " is-embedded" : ""}`}>
      {embedded ? null : (
        <header className="la-page-head">
          <div>
            <h1>{pageTitle}</h1>
            <p className="lede">{pageLede}</p>
          </div>
          <div className="la-page-head-actions">
            {showExtras ? (
              <div className="la-segment" role="tablist" aria-label="Attendance or Leave">
                <button
                  type="button"
                  className="la-segment-btn"
                  role="tab"
                  aria-selected={false}
                  onClick={() => onOpenAttendance?.()}
                  disabled={!onOpenAttendance}
                >
                  Attendance
                </button>
                <button type="button" className="la-segment-btn is-active" role="tab" aria-selected>
                  Leave
                </button>
              </div>
            ) : null}
            {canCreate && showRequests ? (
              <Button type="button" onClick={openApply}>
                Apply for leave
              </Button>
            ) : null}
          </div>
        </header>
      )}

      {embedded && canCreate && showRequests ? (
        <div className="section-head" style={{ marginBottom: "1rem" }}>
          <div className="section-head-copy" />
          <div className="section-head-actions">
            <Button type="button" onClick={openApply}>
              Apply for leave
            </Button>
          </div>
        </div>
      ) : null}

      {showBalances ? (
        <>
          <section className="la-overview-util card card-compact" aria-label="Leave utilization">
            <div className="section-head">
              <div className="section-head-copy">
                <h2>Leave Utilization</h2>
              </div>
            </div>
            <div className="la-overview-util-body">
              <div
                className="la-overview-ring"
                style={{
                  background: `conic-gradient(#0a7a4b ${leaveUtilization.pct}%, #e2e8f0 0)`,
                }}
                aria-label={`${leaveUtilization.pct}% utilized`}
              >
                <div className="la-overview-ring-inner">
                  <strong>{leaveUtilization.pct}%</strong>
                  <span>Utilized</span>
                </div>
              </div>
              <dl className="la-overview-util-stats">
                <div>
                  <dt>Total Entitlement</dt>
                  <dd>{leaveUtilization.entitlement.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Total Used</dt>
                  <dd>{leaveUtilization.used.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>Balance</dt>
                  <dd>{leaveUtilization.balance.toLocaleString()}</dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="la-balance-block">
            <div className="la-section-label">
              <h2>Leave balance</h2>
              <span className="muted">as of {formatShort(todayIso())}</span>
            </div>
            <div className="la-balance-grid">
              {balances.map((row, index) => {
                const pct = ringPercent(row.used || "0", row.annualAllowance);
                return (
                  <article
                    key={row.leaveTypeId}
                    className={`la-balance-card ${balanceTone(index)}`}
                  >
                    <div className="la-balance-copy">
                      <p className="la-balance-type">{row.leaveTypeName}</p>
                      <p className="la-balance-avail">
                        <strong>{row.available ?? row.balance}</strong> days available
                      </p>
                      <p className="muted">
                        Used {row.used ?? "0"} · Pending {row.pending ?? "0"}
                      </p>
                    </div>
                    <div
                      className="la-ring"
                      style={{ background: `conic-gradient(currentColor ${pct}%, #e2e8f0 0)` }}
                      aria-hidden
                    >
                      <span>{pct}%</span>
                    </div>
                  </article>
                );
              })}
              <article className="la-balance-card la-balance-total">
                <p className="la-balance-type">Total available</p>
                <p className="la-balance-avail">
                  <strong>{totalAvailable.toFixed(totalAvailable % 1 ? 2 : 0)}</strong> days
                </p>
                <p className="muted">Across active leave types</p>
              </article>
            </div>
          </section>
        </>
      ) : null}

      {showRequests ? (
        <div className="la-main-grid">
          <section className="card card-compact la-history-card">
            <div className="section-head">
              <div className="section-head-copy">
                <h2>My requests</h2>
              </div>
              <div className="la-filter-row">
                <select
                  value={filters.leaveTypeId}
                  onChange={(e) => setFilters((c) => ({ ...c, leaveTypeId: e.target.value }))}
                  aria-label="Leave type"
                >
                  <option value="">All leave types</option>
                  {leaveTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <select
                  value={filters.status}
                  onChange={(e) => setFilters((c) => ({ ...c, status: e.target.value }))}
                  aria-label="Status"
                >
                  <option value="">All statuses</option>
                  <option value="pending">Pending</option>
                  <option value="approved">Approved</option>
                  <option value="rejected">Rejected</option>
                  <option value="cancelled">Cancelled</option>
                </select>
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
              </div>
            </div>
            {requests.length ? (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Leave type</th>
                      <th>Dates</th>
                      <th>Duration</th>
                      <th>Reason</th>
                      <th>Status</th>
                      <th>Approver comment</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {requests.map((row) => {
                      const started = row.startDate <= todayIso();
                      const canWithdraw =
                        (row.status === "pending" || row.status === "approved") &&
                        (!started || permissions.includes("leave.edit"));
                      return (
                        <tr key={row.id}>
                          <td>{row.leaveType?.name ?? row.leaveTypeId}</td>
                          <td>
                            {formatShort(row.startDate)}
                            {row.endDate !== row.startDate ? ` – ${formatShort(row.endDate)}` : ""}
                          </td>
                          <td>
                            {row.dayCount} day{row.dayCount === "1.00" ? "" : "s"}
                          </td>
                          <td className="muted">{row.reason?.trim() || "—"}</td>
                          <td>
                            <span className={`la-status ${statusClass(row.status)}`}>
                              {row.status}
                            </span>
                          </td>
                          <td className="muted">{row.decisionNote ?? "—"}</td>
                          <td>
                            {canWithdraw ? (
                              <button
                                type="button"
                                className="text-btn is-danger-text"
                                onClick={() => setPendingCancelId(row.id)}
                              >
                                Withdraw
                              </button>
                            ) : (
                              "—"
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="la-empty-panel">
                <h3>No leave requests yet</h3>
                <p>
                  Your personal leave history will appear here once you submit a request
                  {canCreate ? ", or change the date filters above." : "."}
                </p>
                {canCreate ? (
                  <Button type="button" onClick={openApply}>
                    Apply for leave
                  </Button>
                ) : null}
              </div>
            )}
          </section>

          {showExtras ? (
            <aside className="card card-compact la-holiday-card">
              <div className="section-head">
                <div className="section-head-copy">
                  <h2>Upcoming holidays</h2>
                </div>
              </div>
              <div className={`la-mini-cal${calBusy ? " is-busy" : ""}`}>
                <div className="la-mini-cal-head">
                  <button
                    type="button"
                    className="text-btn"
                    aria-label="Previous month"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setCalMonth((c) => {
                        const d = new Date(c.year, c.month - 1, 1);
                        return { year: d.getFullYear(), month: d.getMonth() };
                      });
                    }}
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
                    aria-label="Next month"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      setCalMonth((c) => {
                        const d = new Date(c.year, c.month + 1, 1);
                        return { year: d.getFullYear(), month: d.getMonth() };
                      });
                    }}
                  >
                    ›
                  </button>
                </div>
                <div className="la-mini-cal-grid" aria-hidden>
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
                    const isHoliday = holidayDatesInMonth.has(iso);
                    const isToday = iso === todayIso();
                    return (
                      <span
                        key={iso}
                        className={`la-mini-cal-day${isHoliday ? " is-holiday" : ""}${isToday ? " is-today" : ""}`}
                      >
                        {day}
                      </span>
                    );
                  })}
                </div>
              </div>
              <ul className="la-holiday-list">
                {upcomingHolidays.length ? (
                  upcomingHolidays.map((h) => (
                    <li key={h.id}>
                      <CalendarDays size={14} strokeWidth={2} aria-hidden />
                      <div>
                        <strong>
                          {formatShort(h.date)} · {h.name}
                        </strong>
                        <span className="muted">{h.holidayType}</span>
                      </div>
                    </li>
                  ))
                ) : (
                  <li className="muted">No upcoming holidays published.</li>
                )}
              </ul>
            </aside>
          ) : null}
        </div>
      ) : null}

      {showExtras ? (
        <div className="la-bottom-grid">
          {canViewTeam ? (
            <section className="card card-compact">
              <div className="section-head">
                <div className="section-head-copy">
                  <h2>Team leave calendar</h2>
                </div>
                <input
                  className="la-team-search"
                  value={teamQuery}
                  onChange={(e) => setTeamQuery(e.target.value)}
                  placeholder="Search team"
                  aria-label="Search team"
                />
              </div>
              {filteredTeam.length ? (
                <ul className="la-team-list">
                  {filteredTeam.map((row) => (
                    <li key={row.id}>
                      <span className="la-team-bar" aria-hidden />
                      <div>
                        <strong>{row.membership?.name ?? "Teammate"}</strong>
                        <span className="muted">
                          {formatShort(row.startDate)}
                          {row.endDate !== row.startDate
                            ? ` – ${formatShort(row.endDate)}`
                            : ""} · {row.leaveType?.name ?? "Leave"}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No approved team leave this month in your scope.</p>
              )}
            </section>
          ) : null}

          <section className="card card-compact">
            <h2>Comp-Off</h2>
            <p className="lede">Credits appear after HR verifies holiday work or overtime.</p>
            <p className="muted">
              Use Apply Leave with a Comp-Off leave type when your entity has one configured.
            </p>
          </section>

          <section className="card card-compact">
            <h2>Leave policy</h2>
            <dl className="la-policy-dl">
              <div>
                <dt>Leave types</dt>
                <dd>{leaveTypes.length} active</dd>
              </div>
              <div>
                <dt>Carry-forward</dt>
                <dd>
                  {leaveTypes.some((t) => t.carryForward)
                    ? "Enabled on one or more types"
                    : "Not enabled"}
                </dd>
              </div>
            </dl>
            <p className="muted">Balances and rules come from your entity leave types.</p>
          </section>
        </div>
      ) : null}

      {drawerOpen ? (
        <div className="guide-overlay" role="presentation">
          <form
            className="la-apply-popup"
            role="dialog"
            aria-modal="true"
            aria-labelledby="apply-leave-title"
            onSubmit={(e) => {
              e.preventDefault();
              void submitRequest();
            }}
          >
            <div className="la-drawer-head">
              <div>
                <h2 id="apply-leave-title">Apply for leave</h2>
                <p className="hint">Your request goes to your approver after you submit.</p>
              </div>
              <button
                type="button"
                className="guide-modal-close"
                aria-label="Close"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="la-drawer-body">
              <label className="la-field">
                <span>
                  Leave type <span className="req">*</span>
                </span>
                <select
                  value={form.leaveTypeId}
                  onChange={(e) => setForm((c) => ({ ...c, leaveTypeId: e.target.value }))}
                  required
                >
                  <option value="">Select a leave type</option>
                  {leaveTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="la-drawer-dates">
                <label className="la-field">
                  <span>
                    Start date <span className="req">*</span>
                  </span>
                  <input
                    type="date"
                    value={form.startDate}
                    onChange={(e) =>
                      setForm((c) => ({
                        ...c,
                        startDate: e.target.value,
                        endDate: c.endDate || e.target.value,
                      }))
                    }
                    required
                  />
                </label>
                <label className="la-field">
                  <span>
                    End date <span className="req">*</span>
                  </span>
                  <input
                    type="date"
                    value={form.endDate}
                    min={form.startDate || undefined}
                    onChange={(e) => setForm((c) => ({ ...c, endDate: e.target.value }))}
                    required
                  />
                </label>
              </div>
              <fieldset className="la-duration">
                <legend>
                  Duration <span className="req">*</span>
                </legend>
                <div className="la-duration-options">
                  <label className={`la-duration-option${form.halfDay === "" ? " is-on" : ""}`}>
                    <input
                      type="radio"
                      name="halfDay"
                      checked={form.halfDay === ""}
                      onChange={() => setForm((c) => ({ ...c, halfDay: "" }))}
                    />
                    <span>Full day</span>
                  </label>
                  {(selectedType?.halfDayAllowed ?? true) ? (
                    <>
                      <label
                        className={`la-duration-option${form.halfDay === "am" ? " is-on" : ""}`}
                      >
                        <input
                          type="radio"
                          name="halfDay"
                          checked={form.halfDay === "am"}
                          onChange={() => setForm((c) => ({ ...c, halfDay: "am" }))}
                        />
                        <span>Half day</span>
                        <small>Morning</small>
                      </label>
                      <label
                        className={`la-duration-option${form.halfDay === "pm" ? " is-on" : ""}`}
                      >
                        <input
                          type="radio"
                          name="halfDay"
                          checked={form.halfDay === "pm"}
                          onChange={() => setForm((c) => ({ ...c, halfDay: "pm" }))}
                        />
                        <span>Half day</span>
                        <small>Afternoon</small>
                      </label>
                    </>
                  ) : null}
                </div>
              </fieldset>
              <label className="la-field">
                <span>Reason</span>
                <textarea
                  rows={4}
                  value={form.reason}
                  onChange={(e) => setForm((c) => ({ ...c, reason: e.target.value }))}
                  placeholder="Add a short note for your approver"
                />
              </label>
              {selectedBalance ? (
                <p className="la-drawer-hint is-ok">
                  Available balance: {selectedBalance.available ?? selectedBalance.balance} days
                  {selectedBalance.pending && selectedBalance.pending !== "0.00"
                    ? ` · ${selectedBalance.pending} pending`
                    : ""}
                  . Weekends and holidays are excluded when your entity has them configured.
                </p>
              ) : null}
            </div>
            <div className="la-drawer-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                onClick={() => setDrawerOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Submitting…" : "Submit for Approval"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(pendingCancelId)}
        title="Withdraw leave request?"
        description="This leave request will be cancelled. You can submit a new one later if needed."
        confirmLabel="Withdraw"
        danger
        busy={cancelling}
        onClose={() => !cancelling && setPendingCancelId(null)}
        onConfirm={() => void cancel()}
      />
    </div>
  );
}

export default OrgMyLeavePage;
