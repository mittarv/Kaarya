import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { CalendarDays, FileText, Users } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { LeaveRequest } from "../lib/types";
// Attendance regularization is not in use yet.
// import type { AttendanceRegularization } from "../lib/types";
import LoadingMark from "../ui/LoadingMark";
import OrgPoliciesPage from "./OrgPoliciesPage";

const todayIso = () => new Date().toISOString().slice(0, 10);

const addDaysIso = (days: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

const formatShort = (iso: string) => {
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" });
};

// Attendance regularization is not in use yet.
// const formatCompact = (iso: string) => {
//   const d = new Date(`${iso}T00:00:00`);
//   return d.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "2-digit" });
// };

function MetricCard({
  label,
  value,
  hint,
  tone,
  icon,
  onClick,
}: {
  label: string;
  value: number;
  hint: string;
  tone: string;
  icon: ReactNode;
  onClick?: () => void;
}) {
  const className = `la-overview-metric ${tone}`;
  if (onClick) {
    return (
      <button type="button" className={className} onClick={onClick}>
        <span className="la-overview-metric-icon" aria-hidden>
          {icon}
        </span>
        <span className="la-overview-metric-copy">
          <span className="la-overview-metric-label">{label}</span>
          <strong className="la-overview-metric-value">{value}</strong>
          <span className="la-overview-metric-hint muted">{hint}</span>
        </span>
      </button>
    );
  }
  return (
    <div className={className}>
      <span className="la-overview-metric-icon" aria-hidden>
        {icon}
      </span>
      <span className="la-overview-metric-copy">
        <span className="la-overview-metric-label">{label}</span>
        <strong className="la-overview-metric-value">{value}</strong>
        <span className="la-overview-metric-hint muted">{hint}</span>
      </span>
    </div>
  );
}

type Props = {
  permissions: string[];
  onOpenLeave?: () => void;
  onOpenAttendance?: () => void;
  onOpenApprovals?: () => void;
  variant?: "overview" | "tracker";
};

export default function OrgLeaveAttendanceOverviewPage({
  permissions,
  onOpenLeave,
  onOpenAttendance: _onOpenAttendance,
  onOpenApprovals,
  variant = "overview",
}: Props) {
  const { showError } = useAppSnackbar();
  const canViewLeave = permissions.includes("leave.view") || permissions.includes("leave.approve");
  // Attendance regularization is not in use yet.
  // const canViewAttendance =
  //   permissions.includes("attendance.view") || permissions.includes("attendance.approve");
  const canSeeHolidays =
    permissions.includes("leave.edit") ||
    permissions.includes("policies.configure") ||
    permissions.includes("leave.view") ||
    permissions.includes("leave.approve");
  const [loading, setLoading] = useState(true);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequest[]>([]);
  const [pendingLeave, setPendingLeave] = useState<LeaveRequest[]>([]);
  // Attendance regularization is not in use yet.
  // const [exceptions, setExceptions] = useState<AttendanceRegularization[]>([]);

  const load = useCallback(async () => {
    const today = todayIso();
    const horizon = addDaysIso(30);
    const leavePromise = canViewLeave
      ? api<{ success: true; data: LeaveRequest[] }>(
          `/api/org/leave/requests?from=${today}&to=${horizon}&status=approved`,
        ).catch(() => ({ success: true as const, data: [] as LeaveRequest[] }))
      : Promise.resolve({ success: true as const, data: [] as LeaveRequest[] });

    const pendingPromise = canViewLeave
      ? api<{ success: true; data: LeaveRequest[] }>(
          "/api/org/leave/requests?status=pending",
        ).catch(() => ({ success: true as const, data: [] as LeaveRequest[] }))
      : Promise.resolve({ success: true as const, data: [] as LeaveRequest[] });

    // Attendance regularization is not in use yet.
    // const regsPromise = canViewAttendance
    //   ? api<{ success: true; data: AttendanceRegularization[] }>(
    //       "/api/org/attendance/pending-approvals",
    //     ).catch(() => ({ success: true as const, data: [] as AttendanceRegularization[] }))
    //   : Promise.resolve({ success: true as const, data: [] as AttendanceRegularization[] });

    const [leaveBody, pendingBody] = await Promise.all([leavePromise, pendingPromise]);

    setLeaveRequests(leaveBody.data);
    setPendingLeave(pendingBody.data);
    // setExceptions(regsBody.data);
  }, [canViewLeave]);

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) =>
        showError(
          err instanceof Error ? err.message : "Could not load leave & attendance overview.",
        ),
      )
      .finally(() => setLoading(false));
  }, [load, showError]);

  const today = todayIso();
  const inSeven = addDaysIso(7);

  const onLeaveToday = useMemo(
    () => leaveRequests.filter((row) => row.startDate <= today && row.endDate >= today),
    [leaveRequests, today],
  );

  const upcoming = useMemo(
    () =>
      leaveRequests
        .filter((row) => row.startDate > today && row.startDate <= inSeven)
        .sort((a, b) => a.startDate.localeCompare(b.startDate)),
    [leaveRequests, today, inSeven],
  );

  if (loading) {
    return (
      <LoadingMark label={variant === "tracker" ? "Loading leave tracker" : "Loading overview"} />
    );
  }

  const startingLater = leaveRequests.filter((row) => row.startDate > today);

  if (variant === "tracker") {
    return (
      <div className="la-overview-tables">
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>On leave now</h2>
            </div>
          </div>
          {onLeaveToday.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Leave type</th>
                    <th>From</th>
                    <th>To</th>
                    <th>Days</th>
                  </tr>
                </thead>
                <tbody>
                  {onLeaveToday.map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name || "—"}</td>
                      <td>{row.leaveType?.name || "Leave"}</td>
                      <td>{formatShort(row.startDate)}</td>
                      <td>{formatShort(row.endDate)}</td>
                      <td>{row.dayCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">Nobody in your scope is on leave today.</p>
          )}
        </section>
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Upcoming leave</h2>
            </div>
          </div>
          {startingLater.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Leave type</th>
                    <th>From</th>
                    <th>To</th>
                    <th>Days</th>
                  </tr>
                </thead>
                <tbody>
                  {startingLater.map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name || "—"}</td>
                      <td>{row.leaveType?.name || "Leave"}</td>
                      <td>{formatShort(row.startDate)}</td>
                      <td>{formatShort(row.endDate)}</td>
                      <td>{row.dayCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No upcoming leave in the next 30 days.</p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="la-overview">
      <header className="la-overview-head">
        <div>
          <h1>Leave & Attendance</h1>
          <p className="lede">
            Monitor leave, attendance and workforce exceptions across your organization.
          </p>
        </div>
      </header>

      <section className="la-overview-metrics is-three" aria-label="Summary metrics">
        <MetricCard
          label="Pending Leave Requests"
          value={pendingLeave.length}
          hint="awaiting decision"
          tone="is-sky"
          icon={<FileText size={28} strokeWidth={1.75} />}
          onClick={onOpenApprovals}
        />
        <MetricCard
          label="Employees on Leave Today"
          value={onLeaveToday.length}
          hint="currently away"
          tone="is-mint"
          icon={<Users size={28} strokeWidth={1.75} />}
          onClick={onOpenLeave}
        />
        <MetricCard
          label="Upcoming Leave"
          value={upcoming.length}
          hint="in next 7 days"
          tone="is-sand"
          icon={<CalendarDays size={28} strokeWidth={1.75} />}
          onClick={onOpenLeave}
        />
        {/* Attendance regularization is not in use yet.
        <MetricCard
          label="Flagged Exceptions"
          value={exceptions.length}
          hint="open regularizations"
          tone="is-rose"
          icon={<AlertTriangle size={28} strokeWidth={1.75} />}
          onClick={onOpenAttendance ?? onOpenApprovals}
        />
        */}
      </section>

      {canSeeHolidays ? (
        <section className="la-overview-holidays" aria-label="Holiday calendars">
          <OrgPoliciesPage permissions={permissions} view="holidays" embedded />
        </section>
      ) : null}

      <div className="la-overview-tables is-single">
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Upcoming Leave</h2>
            </div>
          </div>
          {upcoming.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Leave Type</th>
                    <th>From</th>
                    <th>To</th>
                    <th>Days</th>
                  </tr>
                </thead>
                <tbody>
                  {upcoming.slice(0, 8).map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name || "—"}</td>
                      <td>{row.leaveType?.name || "Leave"}</td>
                      <td>{formatShort(row.startDate)}</td>
                      <td>{formatShort(row.endDate)}</td>
                      <td>{row.dayCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No upcoming leave in the next 7 days.</p>
          )}
        </section>

        {/* Attendance regularization is not in use yet.
        <section className="card card-compact">
          <div className="section-head">
            <div className="section-head-copy">
              <h2>Flagged Exceptions</h2>
            </div>
          </div>
          {exceptions.length ? (
            <div className="data-table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Type</th>
                    <th>Date</th>
                    <th>Reason</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {exceptions.slice(0, 8).map((row) => (
                    <tr key={row.id}>
                      <td>{row.membership?.name || "—"}</td>
                      <td>
                        {!row.record?.checkIn
                          ? "Missing Check-in"
                          : !row.record?.checkOut
                            ? "Missing Check-out"
                            : "Attendance correction"}
                      </td>
                      <td>{row.record?.workDate ? formatCompact(row.record.workDate) : "—"}</td>
                      <td className="muted">{row.reason || "—"}</td>
                      <td>
                        <span className="la-status is-rejected">
                          {row.status === "pending" ? "Open" : row.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No open attendance exceptions.</p>
          )}
        </section>
        */}
      </div>
    </div>
  );
}
