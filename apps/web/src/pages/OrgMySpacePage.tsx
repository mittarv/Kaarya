import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Award,
  Cake,
  CalendarDays,
  LogIn,
  LogOut,
  PartyPopper,
  UserCheck,
  type LucideIcon,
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

type DashPerson = { membershipId: string; name: string; label: string; day: number };

type DashHome = {
  monthName: string;
  birthdays: DashPerson[];
  anniversaries: Array<DashPerson & { years: number }>;
  week: { range: string };
  onLeave: Array<{ date: string; name: string }>;
};

type HolidayCalendarRow = {
  status?: string;
  holidays?: Array<{ id: string; name: string; date: string }>;
};

type DashRow = {
  key: string;
  tone: "person" | "date" | "birthday" | "anniversary";
  badge: ReactNode;
  title: string;
  meta: string;
};

const DASH_ROW_LIMIT = 5;

const localToday = () => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

const localDate = (iso: string) => new Date(`${iso}T00:00:00`);

const daysUntil = (iso: string, today: string) =>
  Math.round((localDate(iso).getTime() - localDate(today).getTime()) / 86_400_000);

const relativeDay = (iso: string, today: string, weekday: "short" | "long") => {
  const diff = daysUntil(iso, today);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  return localDate(iso).toLocaleDateString(undefined, { weekday });
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("") || "?";

/** One row per person, with consecutive leave days collapsed into ranges like "Today – Wed". */
const whosOutRows = (onLeave: DashHome["onLeave"], today: string): DashRow[] => {
  const datesByName = new Map<string, Set<string>>();
  for (const row of onLeave) {
    if (row.date < today) continue;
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
        if (run && daysUntil(date, run.at(-1)!) === 1) run.push(date);
        else runs.push([date]);
      }
      const meta = runs
        .map((run) => {
          const first = relativeDay(run[0]!, today, "short");
          return run.length === 1
            ? first
            : `${first} – ${relativeDay(run.at(-1)!, today, "short")}`;
        })
        .join(", ");
      return { name, first: dates[0]!, meta };
    })
    .toSorted((a, b) => a.first.localeCompare(b.first) || a.name.localeCompare(b.name))
    .map((row) => ({
      key: `out-${row.name}`,
      tone: "person" as const,
      badge: initials(row.name),
      title: row.name,
      meta: row.meta,
    }));
};

const holidayRows = (calendars: HolidayCalendarRow[], today: string): DashRow[] => {
  const byKey = new Map<string, { id: string; name: string; date: string }>();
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
    .map((holiday) => {
      const date = localDate(holiday.date);
      const diff = daysUntil(holiday.date, today);
      const weekday = date.toLocaleDateString(undefined, { weekday: "long" });
      const when = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : `In ${diff} days`;
      return {
        key: `holiday-${holiday.id}`,
        tone: "date" as const,
        badge: (
          <>
            <strong>{date.getDate()}</strong>
            <span>{date.toLocaleDateString(undefined, { month: "short" })}</span>
          </>
        ),
        title: holiday.name,
        meta: `${weekday} · ${when}`,
      };
    });
};

const celebrationRows = (home: DashHome | null, todayDay: number): DashRow[] =>
  [
    ...(home?.birthdays ?? []).map((row) => ({
      key: `birthday-${row.membershipId}`,
      tone: "birthday" as const,
      badge: <Cake size={16} />,
      title: row.name,
      day: row.day,
      meta: `Birthday · ${row.day === todayDay ? "Today" : row.label}`,
    })),
    ...(home?.anniversaries ?? []).map((row) => ({
      key: `anniversary-${row.membershipId}`,
      tone: "anniversary" as const,
      badge: <Award size={16} />,
      title: row.name,
      day: row.day,
      meta: `${row.years} year${row.years === 1 ? "" : "s"} at work · ${
        row.day === todayDay ? "Today" : row.label
      }`,
    })),
  ].toSorted((a, b) => a.day - b.day || a.title.localeCompare(b.title));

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
      {isEmployed ? null : (
        <DashAlert
          label="Employee onboarding"
          title="You're not set up as an employee yet"
          text="Add yourself as an employee to check in, apply for leave and show up in team views."
          action={{ label: "Onboard as an employee", to: rewriteNavRoute(slug, "/app/people") }}
        />
      )}
      <EmployeeDashboard showPunch={isEmployed} />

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

function DashListCard({
  title,
  subtitle,
  rows,
  loading,
  empty,
  emptyIcon: EmptyIcon,
}: {
  title: string;
  subtitle: string;
  rows: DashRow[];
  loading: boolean;
  empty: string;
  emptyIcon: LucideIcon;
}) {
  const visible = rows.slice(0, DASH_ROW_LIMIT);
  const hidden = rows.length - visible.length;
  return (
    <section className="dash-card" aria-label={title}>
      <header className="dash-card-head">
        <div>
          <h2>{title}</h2>
          <p className="dash-card-sub">{subtitle}</p>
        </div>
        {!loading && rows.length ? <span className="dash-count">{rows.length}</span> : null}
      </header>
      {loading ? (
        <div className="dash-card-body is-centered">
          <LoadingMark label={`Loading ${title.toLowerCase()}…`} />
        </div>
      ) : rows.length ? (
        <div className="dash-card-body">
          <ul className="dash-list">
            {visible.map((row) => (
              <li key={row.key}>
                <span className={`dash-badge is-${row.tone}`} aria-hidden>
                  {row.badge}
                </span>
                <span className="dash-row-text">
                  <span className="dash-row-title" title={row.title}>
                    {row.title}
                  </span>
                  <span className="dash-row-meta">{row.meta}</span>
                </span>
              </li>
            ))}
          </ul>
          {hidden > 0 ? <p className="dash-more">+{hidden} more</p> : null}
        </div>
      ) : (
        <div className="dash-card-body is-centered dash-empty">
          <EmptyIcon size={22} aria-hidden />
          <span>{empty}</span>
        </div>
      )}
    </section>
  );
}

function EmployeeDashboard({ showPunch }: { showPunch: boolean }) {
  const [home, setHome] = useState<DashHome | null>(null);
  const [loadingHome, setLoadingHome] = useState(true);
  const [homeError, setHomeError] = useState("");
  const [holidays, setHolidays] = useState<HolidayCalendarRow[]>([]);
  const [loadingHolidays, setLoadingHolidays] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoadingHome(true);
    void api<{ success: true; data: DashHome }>("/api/org/me/dashboard")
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
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoadingHolidays(true);
    void api<{ success: true; data: HolidayCalendarRow[] }>(
      "/api/org/holiday-calendars?includeHolidays=true",
    )
      .then((body) => {
        if (!cancelled) setHolidays(body.data);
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

  const user = readUser();
  const membership = activeMembership(user);
  const welcomeName = personDisplayName(
    user?.firstName,
    user?.lastName,
    membership?.organization.name,
    "there",
  );
  const today = localToday();
  const todayLabel = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  return (
    <div className="dash-home">
      <header className="dash-top">
        <div>
          <h1 className="dash-title">Welcome, {welcomeName}!</h1>
          <p className="dash-subtitle">{todayLabel}</p>
        </div>
        {showPunch ? <DashboardPunchCard timeZone={membership?.organization.timezone} /> : null}
      </header>

      {homeError ? (
        <div className="error" role="alert">
          {homeError}
        </div>
      ) : null}

      <div className="dash-board">
        <DashListCard
          title="Who's out"
          subtitle={
            home?.week.range ? `Rest of this week · ${home.week.range}` : "Rest of this week"
          }
          rows={whosOutRows(home?.onLeave ?? [], today)}
          loading={loadingHome}
          empty="Everyone is in for the rest of the week."
          emptyIcon={UserCheck}
        />
        <DashListCard
          title="Upcoming holidays"
          subtitle="Coming up on your calendar"
          rows={holidayRows(holidays, today)}
          loading={loadingHolidays}
          empty="No upcoming holidays on your calendar."
          emptyIcon={CalendarDays}
        />
        <DashListCard
          title="Celebrations"
          subtitle={`Birthdays and work anniversaries · ${home?.monthName ?? "This month"}`}
          rows={celebrationRows(home, new Date().getDate())}
          loading={loadingHome}
          empty="No birthdays or work anniversaries this month."
          emptyIcon={PartyPopper}
        />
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
