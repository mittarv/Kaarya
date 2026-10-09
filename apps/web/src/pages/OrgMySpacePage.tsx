import { useCallback, useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Award,
  Briefcase,
  Calendar,
  CalendarDays,
  FileText,
  Gift,
  LogIn,
  LogOut,
  Mail,
  Users,
} from "lucide-react";
import { api } from "../lib/api";
import { openAttendanceSegment, todayInTimeZone } from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, orgSlugFromUser, readUser } from "../lib/auth";
import { personDisplayName } from "../lib/display-name";
import { rewriteNavRoute } from "../lib/org-routes";
import { ORG_DATA_EVENT } from "../lib/org-events";
import type { AttendanceRecord, OrgSetupProgress, Workspace } from "../lib/types";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select from "../ui/Select";

const formatHire = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  return d.toLocaleDateString(undefined, { day: "2-digit", month: "2-digit", year: "numeric" });
};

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

type DashPerson = { membershipId: string; name: string; label: string; month?: number };

type DashHome = {
  birthdaysTitle: string;
  birthdays: DashPerson[];
  anniversaries: DashPerson[];
  week: { title: string; range: string; days: Array<{ name: string; date: string }> };
  onLeave: Array<{ date: string; name: string }>;
};

type HolidayCalendarRow = {
  status?: string;
  holidays?: Array<{ id: string; name: string; date: string }>;
};

type UpcomingHoliday = { id: string; name: string; date: string };

const UPCOMING_HOLIDAY_LIMIT = 10;

const upcomingHolidays = (calendars: HolidayCalendarRow[], today: string): UpcomingHoliday[] => {
  const byKey = new Map<string, UpcomingHoliday>();
  for (const calendar of calendars) {
    if (calendar.status && calendar.status !== "active") continue;
    for (const holiday of calendar.holidays ?? []) {
      const date = holiday.date?.slice(0, 10);
      if (!date || date < today) continue;
      const key = `${date}:${holiday.name.trim().toLowerCase()}`;
      if (!byKey.has(key)) byKey.set(key, { id: holiday.id, name: holiday.name, date });
    }
  }
  return [...byKey.values()]
    .toSorted((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name))
    .slice(0, UPCOMING_HOLIDAY_LIMIT);
};

const holidayLabel = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });

const localToday = () => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

const shortWeekday = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { weekday: "short" });

const isNextDay = (previous: string, next: string) =>
  new Date(`${next}T00:00:00`).getTime() - new Date(`${previous}T00:00:00`).getTime() ===
  86_400_000;

/** One row per person for the week, with consecutive days collapsed into ranges like "Mon – Wed". */
const weekLeaveRows = (onLeave: Array<{ date: string; name: string }>, today: string) => {
  const datesByName = new Map<string, Set<string>>();
  for (const row of onLeave) {
    const dates = datesByName.get(row.name) ?? new Set<string>();
    dates.add(row.date);
    datesByName.set(row.name, dates);
  }
  return [...datesByName.entries()]
    .map(([name, set]) => {
      const dates = [...set].toSorted();
      const runs: string[][] = [];
      for (const date of dates) {
        const run = runs.at(-1);
        if (run && isNextDay(run.at(-1)!, date)) run.push(date);
        else runs.push([date]);
      }
      const days = runs
        .map((run) =>
          run.length === 1
            ? shortWeekday(run[0]!)
            : `${shortWeekday(run[0]!)} – ${shortWeekday(run.at(-1)!)}`,
        )
        .join(", ");
      return { name, days, first: dates[0]!, onLeaveToday: set.has(today) };
    })
    .toSorted((a, b) => a.first.localeCompare(b.first) || a.name.localeCompare(b.name));
};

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

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export default function OrgMySpacePage({ workspace }: { workspace: Workspace }) {
  const location = useLocation();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const permissions = workspace.permissions || [];
  const isEmployed = workspace.isEmployed !== false;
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

      {workspace.personalProfileComplete === false && workspace.missingProfileFields?.length ? (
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
          {isEmployed ? <KnowledgeMySpaceAlerts slug={slug} permissions={permissions} /> : null}
        </div>
      ) : isEmployed ? (
        <KnowledgeMySpaceAlerts slug={slug} permissions={permissions} />
      ) : null}
      <EmployeeDashboard
        slug={slug}
        showProfile={isEmployed}
        roleLabel={workspace.access?.roleDetail?.name || "Admin"}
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

function KnowledgeMySpaceAlerts({ slug, permissions }: { slug: string; permissions: string[] }) {
  const canPolicies = permissions.includes("knowledge.view");
  const canAnnouncements = permissions.includes("announcements.view");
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
}: {
  slug: string;
  showProfile: boolean;
  roleLabel: string;
}) {
  const [profile, setProfile] = useState<SelfProfileLite | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(showProfile);
  const [home, setHome] = useState<DashHome | null>(null);
  const [loadingHome, setLoadingHome] = useState(true);
  const [homeError, setHomeError] = useState("");
  const [anniversaryMonth, setAnniversaryMonth] = useState(new Date().getMonth() + 1);
  const [holidays, setHolidays] = useState<UpcomingHoliday[]>([]);
  const [loadingHolidays, setLoadingHolidays] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void api<{ success: true; data: HolidayCalendarRow[] }>(
      "/api/org/holiday-calendars?includeHolidays=true",
    )
      .then((body) => {
        if (!cancelled) setHolidays(upcomingHolidays(body.data, localToday()));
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
  }, []);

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
    setLoadingHome(true);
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

  const user = readUser();
  const orgName = user?.memberships?.find((item) => item.organization.slug === slug)?.organization
    .name;
  const welcomeName = personDisplayName(
    profile?.firstName || user?.firstName,
    profile?.lastName || user?.lastName,
    orgName,
    "there",
  );
  const weekLeave = weekLeaveRows(home?.onLeave ?? [], localToday());
  const anniversaryRows = (home?.anniversaries ?? []).filter(
    (row) => row.month === anniversaryMonth,
  );
  return (
    <div className="dash-home">
      <header className="dash-top">
        <div>
          <h1 className="dash-title">Welcome, {welcomeName}!</h1>
        </div>
        {showProfile ? (
          <DashboardPunchCard timeZone={activeMembership(readUser())?.organization.timezone} />
        ) : null}
      </header>

      {homeError ? (
        <div className="error" role="alert">
          {homeError}
        </div>
      ) : null}

      <div className="dash-board">
        <section className="dash-card dash-leave">
          <div className="dash-leave-head">
            <div>
              <h2 className="dash-leave-title">On Leave</h2>
              <span className="dash-leave-range">
                {[home?.week.title ?? "This week", home?.week.range].filter(Boolean).join(" · ")}
              </span>
            </div>
          </div>
          {loadingHome ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading leave status…" />
            </div>
          ) : weekLeave.length ? (
            <ul className="dash-leave-list">
              {weekLeave.map((row) => (
                <li key={row.name} className="dash-leave-item">
                  <div className="dash-leave-avatar-placeholder">
                    {row.name.slice(0, 2).toUpperCase()}
                  </div>
                  <span className="dash-leave-name">{row.name}</span>
                  <span className={`dash-leave-days${row.onLeaveToday ? " is-today" : ""}`}>
                    {row.onLeaveToday ? `Today · ${row.days}` : row.days}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="dash-leave-empty-wrap">
              <div className="dash-leave-empty-icon-box">
                <Calendar size={22} />
              </div>
              <strong className="dash-leave-empty-title">No one is on leave this week.</strong>
              <span className="dash-leave-empty-sub">Enjoy a productive week!</span>
            </div>
          )}
        </section>

        <section className="dash-card dash-profile-card">
          <h2 className="dash-profile-card-title">My Profile</h2>
          {loadingProfile ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading profile…" />
            </div>
          ) : (
            <>
              <div className="dash-profile-top">
                <PersonAvatar
                  firstName={profile?.firstName || user?.firstName}
                  lastName={profile?.lastName || user?.lastName}
                  email={profile?.email || user?.email}
                  avatarUrl={profile?.avatarUrl || user?.avatarUrl}
                  size="lg"
                />
                <strong className="dash-profile-name">
                  {[profile?.firstName || user?.firstName, profile?.lastName || user?.lastName]
                    .filter(Boolean)
                    .join(" ") || "Admin"}
                </strong>
                {showProfile && profile?.designation?.name ? (
                  <span className="dash-profile-role">{profile.designation.name}</span>
                ) : null}
                {showProfile ? (
                  <Link className="dash-profile-btn" to={rewriteNavRoute(slug, "/app/profile")}>
                    View Profile
                  </Link>
                ) : (
                  <>
                    <span className="dash-profile-role">{roleLabel}</span>
                    <Link className="dash-profile-btn" to={rewriteNavRoute(slug, "/app/people")}>
                      Onboard as an employee
                    </Link>
                  </>
                )}
              </div>
              <dl className="dash-profile-meta">
                <div className="dash-profile-meta-row">
                  <Mail size={16} className="dash-meta-icon" />
                  <div>
                    <dt>Email</dt>
                    <dd>{profile?.email || user?.email || "—"}</dd>
                  </div>
                </div>
                {showProfile ? (
                  <>
                    <div className="dash-profile-meta-row">
                      <Briefcase size={16} className="dash-meta-icon" />
                      <div>
                        <dt>Level</dt>
                        <dd>{profile?.salaryGrade?.name || "N/A"}</dd>
                      </div>
                    </div>
                    <div className="dash-profile-meta-row">
                      <Users size={16} className="dash-meta-icon" />
                      <div>
                        <dt>Reporting manager</dt>
                        <dd>{profile?.reportsTo?.name || "—"}</dd>
                      </div>
                    </div>
                    <div className="dash-profile-meta-row">
                      <FileText size={16} className="dash-meta-icon" />
                      <div>
                        <dt>Employee ID</dt>
                        <dd>{profile?.employeeNumber || "—"}</dd>
                      </div>
                    </div>
                    <div className="dash-profile-meta-row">
                      <Calendar size={16} className="dash-meta-icon" />
                      <div>
                        <dt>Hire date</dt>
                        <dd>{formatHire(profile?.joinedOn)}</dd>
                      </div>
                    </div>
                  </>
                ) : null}
              </dl>
            </>
          )}
        </section>

        <section className="dash-card dash-birthdays">
          <div className="dash-card-head">
            <h2>{home?.birthdaysTitle ?? "Birthdays"}</h2>
          </div>
          {loadingHome ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading birthdays…" />
            </div>
          ) : (
            <ul className="dash-birthday-list">
              {home?.birthdays.length ? (
                home.birthdays.map((item, index) => (
                  <li key={item.membershipId} className="dash-birthday-item">
                    <div
                      className={`dash-birthday-icon-box ${index % 2 === 0 ? "is-peach" : "is-blue"}`}
                    >
                      <Gift size={18} />
                    </div>
                    <div className="dash-birthday-info">
                      <span className="dash-birthday-date">{item.label}</span>
                      <strong className="dash-birthday-name">{item.name}</strong>
                    </div>
                  </li>
                ))
              ) : (
                <li className="dash-empty">No birthdays this month.</li>
              )}
            </ul>
          )}
        </section>

        <section className="dash-card dash-holidays">
          <div className="dash-card-head">
            <h2>Upcoming Holidays</h2>
            <Link
              className="dash-card-btn-view-all"
              to={rewriteNavRoute(slug, "/app/time-leave?pane=holidays")}
            >
              View all
            </Link>
          </div>
          {loadingHolidays ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading holidays…" />
            </div>
          ) : holidays.length ? (
            <ul className="dash-birthday-list">
              {holidays.map((holiday) => (
                <li key={holiday.id} className="dash-birthday-item">
                  <div className="dash-birthday-icon-box is-blue">
                    <CalendarDays size={18} />
                  </div>
                  <div className="dash-birthday-info">
                    <span className="dash-birthday-date">{holidayLabel(holiday.date)}</span>
                    <strong className="dash-birthday-name">{holiday.name}</strong>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="dash-empty">No upcoming holidays on your calendar.</p>
          )}
        </section>

        <section className="dash-card dash-anniversaries">
          <div className="dash-card-head">
            <h2>Work Anniversaries</h2>
            <Select
              compact
              className="dash-select"
              aria-label="Anniversary month"
              value={String(anniversaryMonth)}
              onChange={(next) => setAnniversaryMonth(Number(next))}
              options={MONTHS.map((name, index) => ({
                value: String(index + 1),
                label: name,
              }))}
            />
          </div>
          {loadingHome ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading anniversaries…" />
            </div>
          ) : anniversaryRows.length ? (
            <ul className="dash-anniversary-list">
              {anniversaryRows.map((item) => (
                <li key={item.membershipId} className="dash-anniversary-item">
                  <div className="dash-anniversary-icon-box is-green">
                    <Award size={18} />
                  </div>
                  <div className="dash-anniversary-info">
                    <span className="dash-anniversary-date">{item.label}</span>
                    <strong className="dash-anniversary-name">{item.name}</strong>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="dash-anniversary-empty-row">
              <div className="dash-anniversary-icon-box is-green">
                <Award size={20} />
              </div>
              <div>
                <strong className="dash-anniversary-empty-title">
                  No work anniversaries this month.
                </strong>
                <p className="dash-anniversary-empty-sub">
                  We'll notify you when team members reach their milestones.
                </p>
              </div>
            </div>
          )}
        </section>
      </div>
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
  const openSession = Boolean(open);
  const checkedIn = openSession;
  const checkedOut = !openSession && Boolean(todayRecord?.checkOut);
  const statusText = open
    ? `In since ${new Date(open.checkIn).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
    : todayRecord?.checkOut
      ? "Checked out"
      : "Not checked in yet";

  return (
    <div className="dash-punch" aria-label="Daily attendance" title={statusText}>
      <button
        type="button"
        className="dash-punch-btn is-checkin"
        disabled={busy || checkedIn}
        onClick={() => void punch("check_in")}
      >
        <LogIn size={16} aria-hidden />
        <span>{busy && !checkedIn ? "Saving…" : "Check-In"}</span>
      </button>
      <button
        type="button"
        className="dash-punch-btn is-checkout"
        disabled={busy || !checkedIn || checkedOut}
        onClick={() => void punch("check_out")}
      >
        <LogOut size={16} aria-hidden />
        <span>{busy && checkedIn && !checkedOut ? "Saving…" : "Check-Out"}</span>
      </button>
    </div>
  );
}
