import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { LogIn, LogOut } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { rewriteNavRoute } from "../lib/org-routes";
import { ORG_DATA_EVENT } from "../lib/org-events";
import type { AttendanceRecord, OrgSetupProgress, Workspace } from "../lib/types";
import Callout from "../ui/Callout";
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

type DashText = { id: string; text: string };

type DashPerson = { membershipId: string; name: string; label: string; month?: number };

type DashHome = {
  myUpdates: DashText[];
  organizationalUpdates: DashText[];
  birthdaysTitle: string;
  birthdays: DashPerson[];
  anniversaries: DashPerson[];
  week: { title: string; range: string; days: Array<{ name: string; date: string }> };
  onLeave: Array<{ date: string; name: string }>;
  employees: { total: number; series: Array<{ name: string; count: number }> };
};

const TYPE_TONES = ["navy", "teal", "magenta", "amber", "violet"] as const;

const toneFor = (name: string, index: number) => {
  const known: Record<string, (typeof TYPE_TONES)[number]> = {
    User: "navy",
    Contract: "teal",
    "Full-time": "magenta",
    Intern: "amber",
    "Part-time": "violet",
  };
  return known[name] ?? TYPE_TONES[index % TYPE_TONES.length]!;
};

/** Integer ticks from the top of the scale down to zero, with no repeated labels. */
const axisTicks = (max: number) => {
  const top = Math.max(1, max);
  if (top <= 5) {
    return Array.from({ length: top + 1 }, (_, index) => top - index);
  }
  const rough = top / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const residual = rough / magnitude;
  const step =
    residual <= 1
      ? magnitude
      : residual <= 2
        ? 2 * magnitude
        : residual <= 5
          ? 5 * magnitude
          : 10 * magnitude;
  const ceiling = Math.ceil(top / step) * step;
  const ticks: number[] = [];
  for (let value = ceiling; value >= 0; value -= step) ticks.push(value);
  return ticks;
};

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

export default function OrgMySpacePage({
  workspace,
}: {
  workspace: Workspace;
  onEmploymentChange?: () => void;
}) {
  const location = useLocation();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const permissions = workspace.permissions || [];
  const isEmployed = workspace.isEmployed !== false;
  // Setup alerts belong on Admin Overview only — never on employee My Space.
  const seesSetup = false;
  const [setup, setSetup] = useState<OrgSetupProgress | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(!seesSetup);
  const [notices, setNotices] = useState<Array<{ id: string; title: string; body: string }>>([]);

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
    void api<{ success: true; data: Array<{ id: string; title: string; body: string }> }>(
      "/api/org/me/notifications",
    )
      .then((body) => setNotices(body.data.slice(0, 5)))
      .catch(() => setNotices([]));
  }, []);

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

      {notices.length ? (
        <section className="panel" aria-label="Notifications">
          <h2>Notifications</h2>
          <ul className="entity-policy-version-list">
            {notices.map((notice) => (
              <li key={notice.id}>
                <strong>{notice.title}</strong>
                <p className="hint">{notice.body}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {workspace.personalProfileComplete === false && workspace.missingProfileFields?.length ? (
        <Callout
          title="Complete your profile"
          action={{
            label: "Open Profile",
            to: rewriteNavRoute(slug, "/app/profile"),
          }}
        >
          A few required details are still empty.
        </Callout>
      ) : null}

      {isEmployed ? <KnowledgeMySpaceAlerts slug={slug} permissions={permissions} /> : null}
      <EmployeeDashboard slug={slug} showProfile={isEmployed} />

      {/* Exit / resignation entry points are temporarily hidden from My Space. */}
      {/* {isEmployed && !permissions.includes("exit.view") ? (
        <Callout
          title="Resignation & Exit"
          action={{
            label: "Open",
            to: rewriteNavRoute(slug, "/app/exit"),
          }}
        >
          Submit or track your resignation and exit status.
        </Callout>
      ) : null} */}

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
          const pending = list.data.filter((policy) => {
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
    <section className="myspace-knowledge-alerts" aria-label="Company updates">
      {pendingAcks > 0 ? (
        <Callout
          title={`${pendingAcks} policy acknowledgement${pendingAcks === 1 ? "" : "s"} pending`}
          action={{
            label: "Review policies",
            to: rewriteNavRoute(slug, "/app/knowledge?tab=policies"),
          }}
        >
          Read each required policy and confirm you understand it.
        </Callout>
      ) : null}
      {unread > 0 ? (
        <Callout
          title={`${unread} unread announcement${unread === 1 ? "" : "s"}`}
          action={{
            label: "Open announcements",
            to: rewriteNavRoute(slug, "/app/knowledge?tab=announcements"),
          }}
        >
          Stay up to date with company notices targeted to you.
        </Callout>
      ) : null}
    </section>
  );
}

function EmployeeDashboard({ slug, showProfile }: { slug: string; showProfile: boolean }) {
  const [profile, setProfile] = useState<SelfProfileLite | null>(null);
  const [home, setHome] = useState<DashHome | null>(null);
  const [homeError, setHomeError] = useState("");
  const [updateTab, setUpdateTab] = useState<"mine" | "org">("mine");
  const [leaveDay, setLeaveDay] = useState("");
  const [anniversaryMonth, setAnniversaryMonth] = useState(new Date().getMonth() + 1);

  useEffect(() => {
    let cancelled = false;
    if (!showProfile) return;
    void api<{ success: true; data: SelfProfileLite }>("/api/org/me/profile")
      .then((body) => {
        if (!cancelled) setProfile(body.data);
      })
      .catch(() => {
        if (!cancelled) setProfile(null);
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
        setLeaveDay((current) => current || body.data.week.days[0]?.date || "");
      })
      .catch(() => {
        if (!cancelled) {
          setHome(null);
          setHomeError("Could not load the dashboard.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [anniversaryMonth]);

  const user = readUser();
  const leaveNames = (home?.onLeave ?? [])
    .filter((row) => row.date === leaveDay)
    .map((row) => row.name);
  const leaveDayName = home?.week.days.find((day) => day.date === leaveDay)?.name ?? "this day";
  const anniversaryRows = (home?.anniversaries ?? []).filter(
    (row) => row.month === anniversaryMonth,
  );
  const series = home?.employees.series ?? [];
  const chartMax = Math.max(0, ...series.map((item) => item.count));
  const ticks = useMemo(() => axisTicks(chartMax), [chartMax]);
  const axisTop = ticks[0] ?? 1;

  const updates =
    updateTab === "mine" ? (home?.myUpdates ?? []) : (home?.organizationalUpdates ?? []);

  return (
    <div className="dash-home">
      <header className="dash-top">
        <h1>Dashboard</h1>
        {showProfile ? <DashboardPunchCard /> : null}
      </header>
      <div className={`dash-board${showProfile ? "" : " is-org"}`}>
        <section className="dash-card dash-updates">
          <div className="dash-tabs" role="tablist" aria-label="Updates">
            <button
              type="button"
              role="tab"
              aria-selected={updateTab === "mine"}
              className={`dash-tab${updateTab === "mine" ? " is-active" : ""}`}
              onClick={() => setUpdateTab("mine")}
            >
              My updates
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={updateTab === "org"}
              className={`dash-tab${updateTab === "org" ? " is-active" : ""}`}
              onClick={() => setUpdateTab("org")}
            >
              Organizational updates
            </button>
          </div>
          {homeError ? (
            <p className="dash-empty">{homeError}</p>
          ) : (
            <ul className="dash-lines">
              {updates.length ? (
                updates.map((item) => <li key={item.id}>{item.text}</li>)
              ) : (
                <li className="dash-empty">Nothing new right now.</li>
              )}
            </ul>
          )}
        </section>

        <section className="dash-card dash-leave">
          <h2>
            On Leave – {home?.week.title ?? "This week"}
            {home?.week.range ? ` [${home.week.range}]` : ""}
          </h2>
          <Select
            compact
            className="dash-select"
            aria-label="Day of the week"
            value={leaveDay}
            placeholder="Select a day"
            onChange={setLeaveDay}
            options={(home?.week.days ?? []).map((day) => ({
              value: day.date,
              label: day.name,
            }))}
          />
          {leaveNames.length ? (
            <ul className="dash-lines">
              {leaveNames.map((name, index) => (
                <li key={`${leaveDay}-${name}-${index}`}>{name}</li>
              ))}
            </ul>
          ) : (
            <p className="dash-leave-empty">No employees on leave for {leaveDayName}</p>
          )}
        </section>

        {showProfile ? (
          <section className="dash-card dash-profile-card">
            <PersonAvatar
              firstName={profile?.firstName || user?.firstName}
              lastName={profile?.lastName || user?.lastName}
              email={profile?.email || user?.email}
              avatarUrl={profile?.avatarUrl}
              size="lg"
            />
            <Link className="dash-profile-btn" to={rewriteNavRoute(slug, "/app/profile")}>
              View Profile
            </Link>
            <dl className="dash-profile-meta">
              <div>
                <dt>Email:</dt>
                <dd>{profile?.email || user?.email || "—"}</dd>
              </div>
              <div>
                <dt>Level:</dt>
                <dd>{profile?.salaryGrade?.name || "N/A"}</dd>
              </div>
              <div>
                <dt>Reporting Manager:</dt>
                <dd>{profile?.reportsTo?.name || "—"}</dd>
              </div>
              <div>
                <dt>Employee ID:</dt>
                <dd>{profile?.employeeNumber || "—"}</dd>
              </div>
              <div>
                <dt>Hire Date:</dt>
                <dd>{formatHire(profile?.joinedOn)}</dd>
              </div>
            </dl>
          </section>
        ) : null}

        <section className="dash-card dash-birthdays">
          <h2>{home?.birthdaysTitle ?? "Birthdays"}</h2>
          <ul className="dash-lines">
            {home?.birthdays.length ? (
              home.birthdays.map((item) => (
                <li key={item.membershipId}>
                  <strong>{item.label}</strong>
                  <span>– {item.name}</span>
                </li>
              ))
            ) : (
              <li className="dash-empty">No birthdays this month.</li>
            )}
          </ul>
        </section>

        <section className="dash-card dash-chart">
          <div className="dash-chart-pill">
            <span>Employees</span>
            <span className="dash-chart-sep" aria-hidden>
              |
            </span>
            <strong>{home?.employees.total ?? 0}</strong>
          </div>
          <div className="dash-chart-plot">
            <div className="dash-chart-axis">
              {ticks.map((tick) => (
                <span key={tick}>{tick}</span>
              ))}
            </div>
            <div className="dash-bars">
              {series.map((item, index) => (
                <div key={item.name} className="dash-bar-col">
                  <div className="dash-bar-track">
                    <span
                      className={`dash-bar-fill is-${toneFor(item.name, index)}`}
                      style={{ height: `${(item.count / axisTop) * 100}%` }}
                      tabIndex={0}
                      role="img"
                      aria-label={`${item.name}: ${item.count}`}
                    >
                      <span className="dash-bar-tip">{item.count}</span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
            <div className="dash-bar-labels">
              {series.map((item) => (
                <span key={item.name} className="dash-bar-label">
                  {item.name}
                </span>
              ))}
            </div>
          </div>
          <ul className="dash-chart-legend">
            {series.map((item, index) => (
              <li key={item.name}>
                <span className={`is-${toneFor(item.name, index)}`} />
                {item.name}
              </li>
            ))}
          </ul>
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
          <ul className="dash-lines">
            {anniversaryRows.length ? (
              anniversaryRows.map((item) => (
                <li key={item.membershipId}>
                  <strong>{item.label}</strong>
                  <span>– {item.name}</span>
                </li>
              ))
            ) : (
              <li className="dash-empty">No work anniversaries this month.</li>
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}

function DashboardPunchCard() {
  const { showError, showSuccess } = useAppSnackbar();
  const [busy, setBusy] = useState(false);
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);

  const loadToday = useCallback(async () => {
    try {
      const todayIso = new Date().toISOString().slice(0, 10);
      const params = new URLSearchParams({
        perPage: "1",
        from: todayIso,
        to: todayIso,
      });
      const body = await api<{ success: true; data: AttendanceRecord[] }>(
        `/api/org/attendance/me?${params}`,
      );
      setTodayRecord(body.data[0] ?? null);
    } catch {
      /* best effort */
    }
  }, []);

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

  const checkedIn = Boolean(todayRecord?.checkIn);
  const checkedOut = Boolean(todayRecord?.checkOut);
  const openSession = checkedIn && !checkedOut;
  const statusText = openSession
    ? `In since ${new Date(todayRecord!.checkIn!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
    : checkedOut
      ? "Checked out"
      : "Not checked in yet";

  return (
    <div className="dash-punch" aria-label="Daily attendance" title={statusText}>
      <button
        type="button"
        className="dash-punch-btn"
        disabled={busy || openSession}
        onClick={() => void punch("check_in")}
      >
        <LogIn size={16} aria-hidden />
        {busy && !openSession ? "Saving…" : "Check-In"}
      </button>
      <button
        type="button"
        className="dash-punch-btn"
        disabled={busy || !openSession}
        onClick={() => void punch("check_out")}
      >
        <LogOut size={16} aria-hidden />
        {busy && openSession ? "Saving…" : "Check-Out"}
      </button>
    </div>
  );
}
