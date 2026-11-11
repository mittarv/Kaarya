import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Banknote,
  BookOpen,
  ArrowRight,
  CalendarCheck,
  CalendarDays,
  ChevronRight,
  ClipboardList,
  LogIn,
  LogOut,
  Mail,
  User,
} from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { openAttendanceSegment, todayInTimeZone } from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, orgSlugFromUser, readUser } from "../lib/auth";
import { rewriteNavRoute } from "../lib/org-routes";
import { ORG_DATA_EVENT } from "../lib/org-events";
import {
  attendanceModuleEnabled,
  employeesModuleEnabled,
  knowledgeModuleEnabled,
  leaveModuleEnabled,
  payrollModuleEnabled,
} from "../lib/module-access";
import type { AttendanceRecord, LeaveBalance, OrgSetupProgress, Workspace } from "../lib/types";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";
import LoadingMark from "../ui/LoadingMark";
import FormModal from "../ui/FormModal";
import { PersonAvatar } from "../ui/PersonAvatar";

const formatHire = (iso: string | null | undefined) => formatDmy(iso);

type SelfProfileLite = {
  email: string;
  firstName: string;
  lastName: string;
  avatarUrl?: string | null;
  employeeNumber?: string | null;
  joinedOn?: string | null;
  salaryGrade?: { name: string } | null;
  reportsTo?: { name: string } | null;
  designation?: { name: string } | null;
};

type DashHoliday = { id: string; name: string; date: string; holidayType: string };

type DashText = { id: string; text: string };

type DashPerson = { membershipId: string; name: string; label: string; month?: number };

type DashboardListRow = { id: string; name: string; detail: string; date: string };

function DashboardEmptyState({ image, message }: { image: string; message: string }) {
  return (
    <div className="bolt-empty-state">
      <img className="bolt-empty-illustration" src={image} alt="" aria-hidden="true" />
      <p>{message}</p>
    </div>
  );
}

type DashHome = {
  myUpdates: DashText[];
  organizationalUpdates: DashText[];
  birthdaysTitle: string;
  birthdays: DashPerson[];
  anniversaries: DashPerson[];
  week: { title: string; range: string; days: Array<{ name: string; date: string }> };
  onLeave: Array<{ date: string; name: string; membershipId: string }>;
  employees: { total: number; series: Array<{ name: string; count: number }> };
};

const formatLeaveDate = (iso: string) => formatDmy(iso);

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

function DashAlert({
  title,
  text,
  action,
  label,
}: {
  title: string;
  text: string;
  action?: { label: string; to: string };
  label: string;
}) {
  return (
    <section className="dash-profile-banner" role="region" aria-label={label}>
      <div className="dash-profile-banner-body">
        <h3 className="dash-profile-banner-title">{title}</h3>
        <p className="dash-profile-banner-text">{text}</p>
      </div>
      {action ? (
        <Link to={action.to} className="dash-profile-banner-btn">
          {action.label}
        </Link>
      ) : null}
    </section>
  );
}

export default function OrgMySpacePage({ workspace }: { workspace: Workspace }) {
  const location = useLocation();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const isEmployed = workspace.isEmployed !== false;
  const knowledgeOn = knowledgeModuleEnabled(workspace.modules);
  // Setup alerts belong on Admin Overview only — never on employee My Space.
  const seesSetup = false;
  const [setup, setSetup] = useState<OrgSetupProgress | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(!seesSetup);

  const loadSetup = useCallback(async () => {
    if (!seesSetup) {
      setSetupLoaded(true);
      return;
    }
    try {
      const body = await api<{ success: true; data: OrgSetupProgress }>("/api/org/setup-progress");
      setSetup(body.data);
    } catch {
      setSetup(null);
    } finally {
      setSetupLoaded(true);
    }
  }, [seesSetup]);

  useEffect(() => {
    void loadSetup();
  }, [loadSetup, location.pathname]);

  useEffect(() => {
    const refresh = () => void loadSetup();
    window.addEventListener(ORG_DATA_EVENT, refresh);
    return () => window.removeEventListener(ORG_DATA_EVENT, refresh);
  }, [loadSetup]);

  const setupPending = seesSetup && !setupLoaded;
  const setupInProgress = seesSetup && setupLoaded && Boolean(setup && !setup.complete);

  if (setupPending) {
    return <LoadingMark label="Loading Mitt Arv…" fullPage showText />;
  }

  return (
    <div className="myspace">
      {isEmployed || !setupInProgress ? null : (
        <header className="myspace-head">
          <div>
            <h1>Getting started</h1>
          </div>
        </header>
      )}

      <EmployeeDashboard
        slug={slug}
        showProfile={isEmployed}
        roleLabel={workspace.access?.roleDetail?.name || "Admin"}
        topContent={
          <>
            {workspace.personalProfileComplete === false &&
            workspace.missingProfileFields?.length ? (
              <div className="myspace-alerts">
                <DashAlert
                  label="Profile completion prompt"
                  title="Please complete your profile details"
                  text="Complete your personal and employment details to ensure your employee records, identification, and payroll information remain up to date."
                  action={{
                    label: "Complete Profile",
                    to: rewriteNavRoute(slug, "/app/profile"),
                  }}
                />
                {isEmployed ? (
                  <KnowledgeMySpaceAlerts
                    slug={slug}
                    permissions={workspace.permissions}
                    enabled={knowledgeOn}
                  />
                ) : null}
              </div>
            ) : isEmployed ? (
              <KnowledgeMySpaceAlerts
                slug={slug}
                permissions={workspace.permissions}
                enabled={knowledgeOn}
              />
            ) : null}
          </>
        }
        modules={workspace.modules}
      />

      {/* Exit / resignation entry points are temporarily hidden from My Space. */}

      {setup && seesSetup ? (
        <OrgSetupChecklist
          orgSlug={slug}
          progress={setup}
          visibleSteps={setup.steps.filter((step) => !step.complete)}
          onDismissStep={() => undefined}
        />
      ) : null}
    </div>
  );
}

function KnowledgeMySpaceAlerts({
  slug,
  permissions,
  enabled = true,
}: {
  slug: string;
  permissions: string[];
  enabled?: boolean;
}) {
  const canPolicies = enabled && permissions.includes("knowledge.view");
  const canAnnouncements = enabled && permissions.includes("announcements.view");
  const [pendingAcks, setPendingAcks] = useState(0);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (canPolicies) {
          const [list, mine] = await Promise.all([
            api<{
              success: true;
              data: Array<{
                currentVersionId: string | null;
                currentVersion?: { requiresAcknowledgement: boolean; status: string } | null;
                acknowledged?: boolean;
              }>;
              summary?: { pending: number; total: number; acknowledged: number };
            }>("/api/org/company-policies"),
            api<{
              success: true;
              data: Array<{ policyVersionId: string; status: string }>;
            }>("/api/org/company-policies/me/acknowledgements"),
          ]);
          if (cancelled) return;
          const acked = new Set(
            mine.data
              .filter((row) => row.status === "acknowledged")
              .map((row) => row.policyVersionId),
          );
          const pending =
            list.summary?.pending ??
            list.data.filter((policy) => {
              const version = policy.currentVersion;
              return (
                Boolean(policy.currentVersionId) &&
                version?.requiresAcknowledgement &&
                version.status === "published" &&
                !policy.acknowledged &&
                !acked.has(policy.currentVersionId!)
              );
            }).length;
          setPendingAcks(pending);
        }
        if (canAnnouncements) {
          const count = await api<{ success: true; data: { unread: number } }>(
            "/api/org/announcements/unread-count",
          );
          if (!cancelled) setUnread(count.data.unread);
        }
      } catch {
        /* My Space alerts are best-effort */
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [canPolicies, canAnnouncements]);

  if (!pendingAcks && !unread) return null;

  return (
    <div className="myspace-knowledge-alerts" aria-label="Company updates">
      {pendingAcks > 0 ? (
        <DashAlert
          label="Policy acknowledgements"
          title={`${pendingAcks} policy acknowledgement${pendingAcks === 1 ? "" : "s"} pending`}
          text="Read each required policy and confirm you understand it."
          action={{
            label: "Review policies",
            to: rewriteNavRoute(slug, "/app/knowledge?tab=policies"),
          }}
        />
      ) : null}
      {unread > 0 ? (
        <DashAlert
          label="Unread announcements"
          title={`${unread} unread announcement${unread === 1 ? "" : "s"}`}
          text="Stay up to date with company notices targeted to you."
          action={{
            label: "Open announcements",
            to: rewriteNavRoute(slug, "/app/knowledge?tab=announcements"),
          }}
        />
      ) : null}
    </div>
  );
}

function EmployeeDashboard({
  slug,
  showProfile,
  roleLabel,
  topContent,
  modules,
}: {
  slug: string;
  showProfile: boolean;
  roleLabel: string;
  topContent?: ReactNode;
  modules?: Workspace["modules"];
}) {
  const attendanceOn = attendanceModuleEnabled(modules);
  const leaveOn = leaveModuleEnabled(modules);
  const payrollOn = payrollModuleEnabled(modules);
  const knowledgeOn = knowledgeModuleEnabled(modules);
  const employeesOn = employeesModuleEnabled(modules);

  const [profile, setProfile] = useState<SelfProfileLite | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(showProfile);
  const [home, setHome] = useState<DashHome | null>(null);
  const [loadingHome, setLoadingHome] = useState(true);
  const [homeError, setHomeError] = useState("");
  const [holidays, setHolidays] = useState<DashHoliday[]>([]);
  const [loadingHolidays, setLoadingHolidays] = useState(true);
  const [visibleHolidays, setVisibleHolidays] = useState<number | null>(null);
  const holidaysListRef = useRef<HTMLUListElement>(null);
  const [listDialog, setListDialog] = useState<{ title: string; rows: DashboardListRow[] } | null>(
    null,
  );
  const [stats, setStats] = useState({
    leaveDays: null as number | null,
    attendancePct: null as number | null,
  });
  const anniversaryMonth = new Date().getMonth() + 1;

  useEffect(() => {
    let cancelled = false;
    if (!showProfile) return;
    setLoadingProfile(true);
    void api<{ success: true; data: SelfProfileLite }>("/api/org/me/profile")
      .then((body) => {
        if (!cancelled) setProfile(body.data);
      })
      .catch(() => {
        if (!cancelled) setProfile(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingProfile(false);
      });
    return () => {
      cancelled = true;
    };
  }, [showProfile]);

  useEffect(() => {
    let cancelled = false;
    void api<{ success: true; data: DashHome }>(
      `/api/org/me/dashboard?anniversaryMonth=${anniversaryMonth}`,
    )
      .then((body) => {
        if (cancelled) return;
        setHomeError("");
        setHome(body.data);
      })
      .catch(() => {
        if (!cancelled) {
          setHome(null);
          setHomeError("Could not load the dashboard.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingHome(false);
      });
    return () => {
      cancelled = true;
    };
  }, [anniversaryMonth]);

  useEffect(() => {
    let cancelled = false;
    if (!attendanceOn) {
      setHolidays([]);
      setLoadingHolidays(false);
      return;
    }
    void api<{
      success: true;
      data: Array<{ status?: string; holidays?: DashHoliday[] }>;
    }>("/api/org/holiday-calendars?includeHolidays=true")
      .then((body) => {
        if (cancelled) return;
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const seen = new Set<string>();
        const upcoming: DashHoliday[] = [];
        for (const calendar of body.data) {
          if (calendar.status && calendar.status !== "active") continue;
          for (const holiday of calendar.holidays ?? []) {
            if (!holiday.date || !holiday.name) continue;
            const date = holiday.date.slice(0, 10);
            const when = new Date(`${date}T00:00:00`);
            if (Number.isNaN(when.getTime()) || when < today) continue;
            const key = `${date}:${holiday.name}`;
            if (seen.has(key)) continue;
            seen.add(key);
            upcoming.push({
              id: holiday.id || key,
              name: holiday.name,
              date,
              holidayType: holiday.holidayType,
            });
          }
        }
        upcoming.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
        setHolidays(upcoming);
      })
      .catch(() => {
        if (!cancelled) setHolidays([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingHolidays(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attendanceOn]);

  useLayoutEffect(() => {
    const list = holidaysListRef.current;
    if (!list || holidays.length === 0) {
      setVisibleHolidays(null);
      return;
    }
    const measure = () => {
      list.classList.add("is-measuring");
      const items = [...list.children] as HTMLElement[];
      const available = list.clientHeight;
      const gap = Number.parseFloat(getComputedStyle(list).rowGap) || 0;
      let used = 0;
      let fit = items.length;
      for (let index = 0; index < items.length; index += 1) {
        const height = items[index]?.offsetHeight ?? 0;
        const next = used + height + (index > 0 ? gap : 0);
        if (next > available + 1) {
          fit = index;
          break;
        }
        used = next;
      }
      list.classList.remove("is-measuring");
      const next = fit < items.length ? Math.max(fit, 1) : null;
      setVisibleHolidays((current) => (current === next ? current : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    if (list.parentElement) observer.observe(list.parentElement);
    return () => observer.disconnect();
  }, [holidays.length, loadingHolidays]);

  useEffect(() => {
    let cancelled = false;
    const now = new Date();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const from = `${now.getFullYear()}-${month}-01`;
    const to = `${now.getFullYear()}-${month}-${String(now.getDate()).padStart(2, "0")}`;
    void Promise.all([
      leaveOn
        ? api<{ success: true; data: LeaveBalance[] }>("/api/org/leave/balances").catch(() => ({
            success: true as const,
            data: [] as LeaveBalance[],
          }))
        : Promise.resolve({ success: true as const, data: [] as LeaveBalance[] }),
      attendanceOn
        ? api<{ success: true; data: AttendanceRecord[] }>(
            `/api/org/attendance/me?perPage=100&from=${from}&to=${to}`,
          ).catch(() => ({ success: true as const, data: [] as AttendanceRecord[] }))
        : Promise.resolve({ success: true as const, data: [] as AttendanceRecord[] }),
    ]).then(([balances, attendance]) => {
      if (cancelled) return;
      const leaveDays = balances.data.reduce((sum, row) => {
        if (row.status && row.status !== "active") return sum;
        if (row.paid === false || row.compOff) return sum;
        const value = Number.parseFloat(row.available ?? row.balance ?? "0");
        return Number.isFinite(value) ? sum + value : sum;
      }, 0);
      const counted = attendance.data.filter(
        (row) => !["holiday", "week_off", "weekly_off"].includes(row.status),
      );
      const present = counted.filter(
        (row) =>
          ["present", "late", "half_day", "work_from_home"].includes(row.status) ||
          Boolean(row.checkIn),
      );
      setStats({
        leaveDays: Number.isFinite(leaveDays) ? leaveDays : null,
        attendancePct: counted.length ? Math.round((present.length / counted.length) * 100) : null,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [leaveOn, attendanceOn]);

  const [openRequestsWidget, setOpenRequestsWidget] = useState<{
    openCount: number;
    recentOpen: Array<{
      id: string;
      reference: string;
      requestTypeLabel: string;
      commonStatus: string;
      displayStatus: string;
      submittedAt: string;
    }>;
  }>({ openCount: 0, recentOpen: [] });

  useEffect(() => {
    let cancelled = false;
    api<{
      success: true;
      data: {
        openCount: number;
        recentOpen: Array<{
          id: string;
          reference: string;
          requestTypeLabel: string;
          commonStatus: string;
          displayStatus: string;
          submittedAt: string;
        }>;
      };
    }>("/api/org/my-requests/dashboard-widget")
      .then((res) => {
        if (!cancelled && res.data) {
          setOpenRequestsWidget(res.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const user = readUser();
  const welcomeName =
    [profile?.firstName || user?.firstName, profile?.lastName || user?.lastName]
      .map((part) => part?.trim())
      .filter(Boolean)
      .join(" ") || "there";
  const weekLeave = [...(home?.onLeave ?? [])].sort((a, b) =>
    a.date === b.date ? a.name.localeCompare(b.name) : a.date.localeCompare(b.date),
  );
  const leavePeople = [
    ...weekLeave.reduce((map, row) => {
      const current = map.get(row.membershipId);
      if (!current || row.date < current.date) map.set(row.membershipId, row);
      return map;
    }, new Map<string, (typeof weekLeave)[number]>()),
  ].map(([, row]) => row);

  const leaveLabel =
    stats.leaveDays === null
      ? "—"
      : Number.isInteger(stats.leaveDays)
        ? String(stats.leaveDays)
        : stats.leaveDays.toFixed(1);
  const displayName =
    [profile?.firstName || user?.firstName, profile?.lastName || user?.lastName]
      .filter(Boolean)
      .join(" ") || "Admin";

  const loadingBoard = loadingHome;

  return (
    <div className="dash-home bolt-dash">
      <header className="dash-top">
        <div>
          <h1 className="dash-title">
            Welcome, <span className="dash-title-name">{welcomeName}</span>!
          </h1>
        </div>
        {showProfile && attendanceOn ? (
          <DashboardPunchCard timeZone={activeMembership(readUser())?.organization.timezone} />
        ) : null}
      </header>

      {topContent}

      {homeError ? (
        <div className="error" role="alert">
          {homeError}
        </div>
      ) : null}

      {loadingBoard ? (
        <LoadingMark label="Loading dashboard" />
      ) : (
        <div className="bolt-layout">
          <div className="bolt-main">
            {leaveOn || attendanceOn ? (
              <div
                className={`bolt-kpis ${
                  leaveOn && attendanceOn ? "bolt-kpis-two" : "bolt-kpis-one"
                }`}
              >
                {leaveOn ? (
                  <Link className="bolt-kpi" to={rewriteNavRoute(slug, "/app/time-leave")}>
                    <span className="bolt-kpi-top">
                      <span className="bolt-kpi-icon tone-green" aria-hidden>
                        <CalendarDays size={18} />
                      </span>
                      <span className="bolt-kpi-label">Leave balance</span>
                      <ChevronRight size={16} />
                    </span>
                    <strong>
                      {leaveLabel} <small>days available</small>
                    </strong>
                    <span>Across eligible leave types</span>
                  </Link>
                ) : null}
                {attendanceOn ? (
                  <Link className="bolt-kpi" to={rewriteNavRoute(slug, "/app/time-leave")}>
                    <span className="bolt-kpi-top">
                      <span className="bolt-kpi-icon tone-blue" aria-hidden>
                        <CalendarCheck size={18} />
                      </span>
                      <span className="bolt-kpi-label">Attendance</span>
                      <ChevronRight size={16} />
                    </span>
                    <strong>
                      {stats.attendancePct === null ? "—" : `${stats.attendancePct}%`}
                    </strong>
                    <span>Attendance this month</span>
                  </Link>
                ) : null}
              </div>
            ) : null}

            {leaveOn || knowledgeOn || payrollOn ? (
              <section className="bolt-quick-block">
                <div className="bolt-card-head">
                  <h2>Quick Actions</h2>
                </div>
                <div className="bolt-quick">
                  {leaveOn ? (
                    <Link
                      className="bolt-quick-item"
                      to={rewriteNavRoute(slug, "/app/time-leave?apply=1")}
                    >
                      <span className="bolt-quick-icon tone-green" aria-hidden>
                        <CalendarDays size={18} />
                      </span>
                      <span>
                        <strong>Apply for Leave</strong>
                        <small>Submit a new leave request</small>
                      </span>
                      <ChevronRight size={16} aria-hidden />
                    </Link>
                  ) : null}
                  {knowledgeOn ? (
                    <Link
                      className="bolt-quick-item"
                      to={rewriteNavRoute(slug, "/app/knowledge?tab=policies")}
                    >
                      <span className="bolt-quick-icon tone-violet" aria-hidden>
                        <BookOpen size={18} />
                      </span>
                      <span>
                        <strong>View Policies</strong>
                        <small>Review company policies</small>
                      </span>
                      <ChevronRight size={16} aria-hidden />
                    </Link>
                  ) : null}
                  {payrollOn ? (
                    <Link className="bolt-quick-item" to={rewriteNavRoute(slug, "/app/payslips")}>
                      <span className="bolt-quick-icon tone-blue" aria-hidden>
                        <Banknote size={18} />
                      </span>
                      <span>
                        <strong>View Payslips</strong>
                        <small>Access your salary slips</small>
                      </span>
                      <ChevronRight size={16} aria-hidden />
                    </Link>
                  ) : null}
                </div>
              </section>
            ) : null}

            <div className="bolt-split">
              {leaveOn ? (
                <section className="bolt-card is-fixed">
                  <div className="bolt-card-head">
                    <h2>On Leave This Week</h2>
                    {leavePeople.length > 3 ? (
                      <button
                        type="button"
                        className="overview-view-all"
                        onClick={() =>
                          setListDialog({
                            title: "On Leave This Week",
                            rows: leavePeople.map((row) => ({
                              id: row.membershipId,
                              name: row.name,
                              detail: "On leave",
                              date: formatLeaveDate(row.date),
                            })),
                          })
                        }
                      >
                        View all <ArrowRight size={14} aria-hidden />
                      </button>
                    ) : null}
                  </div>
                  {leavePeople.length ? (
                    <ul className="bolt-rows">
                      {leavePeople.slice(0, 3).map((row) => (
                        <li key={row.membershipId}>
                          <span className="bolt-avatar" aria-hidden>
                            {initials(row.name)}
                          </span>
                          <span>
                            {employeesOn ? (
                              <Link
                                className="bolt-leave-person-link"
                                to={rewriteNavRoute(
                                  slug,
                                  `/app/people?highlight=${encodeURIComponent(row.membershipId)}`,
                                )}
                              >
                                <strong>{row.name}</strong>
                              </Link>
                            ) : (
                              <strong>{row.name}</strong>
                            )}
                            <small>On leave</small>
                          </span>
                          <time>{formatLeaveDate(row.date)}</time>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <DashboardEmptyState
                      image="/images/dashboard/dashboard-no-leave.png"
                      message="No one is on leave this week."
                    />
                  )}
                </section>
              ) : null}

              <section className="bolt-card is-fixed">
                <div className="bolt-card-head">
                  <h2>Birthdays This Month</h2>
                  {home && home.birthdays.length > 3 ? (
                    <button
                      type="button"
                      className="overview-view-all"
                      onClick={() =>
                        setListDialog({
                          title: "Birthdays This Month",
                          rows: home.birthdays.map((item) => ({
                            id: item.membershipId,
                            name: item.name,
                            detail: "Birthday",
                            date: item.label,
                          })),
                        })
                      }
                    >
                      View all <ArrowRight size={14} aria-hidden />
                    </button>
                  ) : null}
                </div>
                {home?.birthdays.length ? (
                  <ul className="bolt-rows">
                    {home.birthdays.slice(0, 3).map((item) => (
                      <li key={item.membershipId}>
                        <span className="bolt-avatar" aria-hidden>
                          {initials(item.name)}
                        </span>
                        <span>
                          <strong>{item.name}</strong>
                        </span>
                        <time>{item.label}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <DashboardEmptyState
                    image="/images/dashboard/dashboard-no-birthdays.png"
                    message="No birthdays this month."
                  />
                )}
              </section>
            </div>

            <div className="bolt-split">
              {attendanceOn ? (
                <section className="bolt-card is-fixed">
                  <div className="bolt-card-head">
                    <h2>Upcoming Holidays</h2>
                    {!loadingHolidays && visibleHolidays !== null ? (
                      <button
                        type="button"
                        className="overview-view-all"
                        onClick={() =>
                          setListDialog({
                            title: "Upcoming Holidays",
                            rows: holidays.map((holiday) => ({
                              id: holiday.id,
                              name: holiday.name,
                              detail: holiday.holidayType,
                              date: formatLeaveDate(holiday.date),
                            })),
                          })
                        }
                      >
                        View all <ArrowRight size={14} aria-hidden />
                      </button>
                    ) : null}
                  </div>
                  {loadingHolidays ? (
                    <LoadingMark label="Loading holidays" />
                  ) : holidays.length ? (
                    <ul ref={holidaysListRef} className="bolt-rows bolt-holiday-rows">
                      {holidays.map((holiday, index) => (
                        <li
                          key={holiday.id}
                          className={
                            visibleHolidays !== null && index >= visibleHolidays
                              ? "is-clipped"
                              : undefined
                          }
                        >
                          <span>
                            <strong>{holiday.name}</strong>
                          </span>
                          <time>{formatLeaveDate(holiday.date)}</time>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <DashboardEmptyState
                      image="/images/dashboard/dashboard-no-holidays.png"
                      message="No upcoming holidays."
                    />
                  )}
                </section>
              ) : null}

              <section className="bolt-card is-fixed">
                <div className="bolt-card-head">
                  <h2>Work Anniversaries</h2>
                  {home && home.anniversaries.length > 3 ? (
                    <button
                      type="button"
                      className="overview-view-all"
                      onClick={() =>
                        setListDialog({
                          title: "Work Anniversaries",
                          rows: home.anniversaries.map((item) => ({
                            id: item.membershipId,
                            name: item.name,
                            detail: "Work anniversary",
                            date: item.label,
                          })),
                        })
                      }
                    >
                      View all <ArrowRight size={14} aria-hidden />
                    </button>
                  ) : null}
                </div>
                {home?.anniversaries.length ? (
                  <ul className="bolt-rows">
                    {home.anniversaries.slice(0, 3).map((item) => (
                      <li key={item.membershipId}>
                        <span className="bolt-avatar" aria-hidden>
                          {initials(item.name)}
                        </span>
                        <span>
                          <strong>{item.name}</strong>
                        </span>
                        <time>{item.label}</time>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <DashboardEmptyState
                    image="/images/dashboard/dashboard-no-anniversaries.png"
                    message="No work anniversaries this month."
                  />
                )}
              </section>
            </div>

            <div className="bolt-split">
              <section className="bolt-card is-fixed mr-widget-card">
                <div className="bolt-card-head">
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                    <h2>My Open Requests</h2>
                    {openRequestsWidget.openCount > 0 ? (
                      <span className="mr-badge-count">{openRequestsWidget.openCount}</span>
                    ) : null}
                  </div>
                  <Link
                    to={rewriteNavRoute(slug, "/app/my-requests")}
                    className="overview-view-all"
                  >
                    View all <ArrowRight size={14} aria-hidden />
                  </Link>
                </div>
                {openRequestsWidget.recentOpen.length ? (
                  <ul className="bolt-rows mr-widget-rows">
                    {openRequestsWidget.recentOpen.map((item) => (
                      <li key={item.id} className="mr-widget-row">
                        <span className="mr-widget-icon" aria-hidden>
                          <ClipboardList size={16} />
                        </span>
                        <span className="mr-widget-info">
                          <Link
                            to={rewriteNavRoute(slug, `/app/my-requests?id=${item.id}`)}
                            className="mr-widget-link"
                          >
                            <strong>{item.requestTypeLabel}</strong>
                          </Link>
                          <small className="muted">{item.reference}</small>
                        </span>
                        <span className={`mr-status-pill is-${item.commonStatus}`}>
                          {item.displayStatus}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="bolt-empty-state">
                    <p>No open requests.</p>
                  </div>
                )}
              </section>
            </div>
          </div>

          <aside className="bolt-side">
            <div className="bolt-profile">
              <PersonAvatar
                firstName={profile?.firstName || user?.firstName}
                lastName={profile?.lastName || user?.lastName}
                email={profile?.email || user?.email}
                avatarUrl={profile?.avatarUrl}
                size="lg"
              />
              <strong className="bolt-profile-name">{displayName}</strong>
              <span className="bolt-profile-role">
                {showProfile ? profile?.designation?.name || roleLabel : roleLabel}
              </span>
              <Link
                className="bolt-profile-btn"
                to={rewriteNavRoute(slug, showProfile ? "/app/profile" : "/app/people")}
              >
                <User size={14} aria-hidden />
                {showProfile ? "View Profile" : "Onboard as an employee"}
                <ChevronRight size={14} aria-hidden />
              </Link>
              {showProfile && loadingProfile ? <p className="hint">Loading profile…</p> : null}
              <h3>Employee Information</h3>
              <dl>
                <div>
                  <dt>Email</dt>
                  <dd>
                    <Mail size={14} aria-hidden />
                    <span>{profile?.email || user?.email || "—"}</span>
                  </dd>
                </div>
                <div>
                  <dt>Level</dt>
                  <dd>{profile?.salaryGrade?.name || "—"}</dd>
                </div>
                <div>
                  <dt>Reporting Manager</dt>
                  <dd>{profile?.reportsTo?.name || "—"}</dd>
                </div>
                <div>
                  <dt>Employee ID</dt>
                  <dd>{profile?.employeeNumber || "—"}</dd>
                </div>
                <div>
                  <dt>Hire Date</dt>
                  <dd>{formatHire(profile?.joinedOn)}</dd>
                </div>
              </dl>
            </div>
          </aside>
        </div>
      )}
      <FormModal
        open={Boolean(listDialog)}
        title={listDialog?.title ?? "Dashboard details"}
        description="Full list"
        submitLabel="Close"
        hideCancel
        pinned
        className="myspace-list-modal"
        onClose={() => setListDialog(null)}
        onSubmit={() => setListDialog(null)}
      >
        <ul className="bolt-rows myspace-list-dialog-rows">
          {listDialog?.rows.map((row) => (
            <li key={row.id}>
              <span className="bolt-avatar" aria-hidden>
                {initials(row.name)}
              </span>
              <span className="myspace-list-dialog-copy">
                <strong>{row.name}</strong>
                <small>{row.detail}</small>
              </span>
              <time>{row.date}</time>
            </li>
          ))}
        </ul>
      </FormModal>
    </div>
  );
}

function DashboardPunchCard({ timeZone }: { timeZone?: string | null }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [busy, setBusy] = useState(false);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);

  const loadToday = useCallback(async () => {
    try {
      const todayIso = todayInTimeZone(timeZone);
      const params = new URLSearchParams({
        perPage: "1",
        from: todayIso,
        to: todayIso,
      });
      const body = await api<{ success: true; data: AttendanceRecord[] }>(
        `/api/org/attendance/me?${params}`,
      );
      setTodayRecord(body.data.find((row) => row.workDate.slice(0, 10) === todayIso) ?? null);
    } catch {
      /* best effort */
    }
  }, [timeZone]);

  useEffect(() => {
    void loadToday();
  }, [loadToday]);

  const punch = async (action: "check_in" | "check_out") => {
    setBusy(true);
    try {
      const body = await api<{ success: true; data: AttendanceRecord }>(
        "/api/org/attendance/punch",
        {
          method: "POST",
          body: JSON.stringify({ action }),
        },
      );
      setTodayRecord(body.data);
      showSuccess(action === "check_out" ? "Checked out." : "Checked in.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not record attendance.");
    } finally {
      setBusy(false);
    }
  };

  const open =
    todayRecord?.workDate?.slice(0, 10) === todayInTimeZone(timeZone)
      ? openAttendanceSegment(todayRecord)
      : null;
  const checkedIn = Boolean(open);
  const statusText = open
    ? `In since ${new Date(open.checkIn).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
    : todayRecord?.checkOut
      ? "Checked out"
      : "Not checked in yet";

  return (
    <div className="dash-punch" aria-label="Daily attendance" title={statusText}>
      {checkedIn ? (
        <button
          type="button"
          className="dash-punch-btn is-checkout"
          disabled={busy}
          onClick={() => void punch("check_out")}
        >
          <LogOut size={16} aria-hidden />
          <span>{busy ? "Saving…" : "Check-Out"}</span>
        </button>
      ) : (
        <button
          type="button"
          className="dash-punch-btn is-checkin"
          disabled={busy}
          onClick={() => void punch("check_in")}
        >
          <LogIn size={16} aria-hidden />
          <span>{busy ? "Saving…" : "Check-In"}</span>
        </button>
      )}
    </div>
  );
}
