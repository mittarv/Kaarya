import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Award,
  Bell,
  Briefcase,
  Calendar,
  FileText,
  Gift,
  LogIn,
  LogOut,
  Mail,
  PartyPopper,
  Shield,
  UserPlus,
  Users,
  Trophy,
  Volume2,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { openAttendanceSegment, todayInTimeZone } from "../lib/attendance-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { activeMembership, orgSlugFromUser, readUser } from "../lib/auth";
import { personDisplayName } from "../lib/display-name";
import { rewriteNavRoute } from "../lib/org-routes";
import { ORG_DATA_EVENT } from "../lib/org-events";
import { AWARD_LABELS, type RewardHighlights } from "../lib/rewards";
import { canParticipateInRewards, rewardsModuleEnabled } from "../lib/rewards-access";
import type { AttendanceRecord, OrgSetupProgress, Workspace } from "../lib/types";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select from "../ui/Select";

const getUpdateIconData = (text: string) => {
  const lower = text.toLowerCase();
  if (
    lower.includes("leave") ||
    lower.includes("holiday") ||
    lower.includes("vacation") ||
    lower.includes("pending")
  ) {
    return { icon: Calendar, boxClass: "is-green" };
  }
  if (
    lower.includes("meeting") ||
    lower.includes("approved") ||
    lower.includes("scheduled") ||
    lower.includes("notice") ||
    lower.includes("annual")
  ) {
    return { icon: Volume2, boxClass: "is-purple" };
  }
  if (
    lower.includes("policy") ||
    lower.includes("profile") ||
    lower.includes("security") ||
    lower.includes("updated")
  ) {
    return { icon: Shield, boxClass: "is-blue" };
  }
  if (
    lower.includes("join") ||
    lower.includes("joinee") ||
    lower.includes("team") ||
    lower.includes("member")
  ) {
    return { icon: UserPlus, boxClass: "is-orange" };
  }
  return { icon: Bell, boxClass: "is-slate" };
};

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

const toneFor = (index: number) => TYPE_TONES[index % TYPE_TONES.length]!;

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

const localToday = () => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

const leaveDayForWeek = (days: Array<{ name: string; date: string }>, current: string) => {
  if (current && days.some((day) => day.date === current)) return current;
  const today = localToday();
  const byDate = days.find((day) => day.date === today);
  if (byDate) return byDate.date;
  const weekday = new Date().toLocaleDateString("en-US", { weekday: "long" });
  return days.find((day) => day.name === weekday)?.date || days[0]?.date || "";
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
      {isEmployed &&
      rewardsModuleEnabled(workspace.modules) &&
      canParticipateInRewards(workspace.permissions) ? (
        <RewardsMySpace slug={slug} />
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

const winBannerKey = (cycleId: string) => `hrms_rewards_win_seen:${cycleId}`;

/** Latest announced winners, plus a dismissible note when the viewer is one of them. */
function RewardsMySpace({ slug }: { slug: string }) {
  const [data, setData] = useState<RewardHighlights>(null);
  const [bannerHidden, setBannerHidden] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api<{ success: true; data: RewardHighlights }>("/api/org/me/rewards/highlights")
      .then((body) => {
        if (cancelled) return;
        setData(body.data);
        if (body.data) {
          setBannerHidden(localStorage.getItem(winBannerKey(body.data.cycle.id)) === "1");
        }
      })
      .catch(() => {
        /* the winners card is best-effort */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!data || !data.winners.length) return null;
  const rewardsPath = rewriteNavRoute(slug, "/app/rewards");
  const myAwards = data.myAwards.map((award) => AWARD_LABELS[award]).join(" and ");

  return (
    <div className="rr-myspace">
      {data.myAwards.length && !bannerHidden ? (
        <section className="rr-win-banner" role="region" aria-label="Your award">
          <PartyPopper size={22} aria-hidden />
          <div>
            <h3>Congratulations!</h3>
            <p>
              You won {myAwards} for {data.cycle.label}.
            </p>
          </div>
          <button
            type="button"
            className="rr-win-dismiss"
            aria-label="Dismiss"
            onClick={() => {
              localStorage.setItem(winBannerKey(data.cycle.id), "1");
              setBannerHidden(true);
            }}
          >
            <X size={16} aria-hidden />
          </button>
        </section>
      ) : null}
      <section className="bolt-card rr-myspace-card">
        <div className="bolt-card-head">
          <h2>
            <Trophy size={16} aria-hidden /> {data.cycle.label} winners
          </h2>
          <Link to={`${rewardsPath}?tab=winners`}>View all</Link>
        </div>
        <ul className="rr-myspace-winners">
          {data.winners.map((winner) => (
            <li key={winner.id}>
              <PersonAvatar
                firstName={winner.person?.name ?? "?"}
                avatarUrl={winner.person?.avatarUrl}
                size="sm"
              />
              <span>
                <strong>{winner.person?.name ?? "Former employee"}</strong>
                <small>{AWARD_LABELS[winner.awardType]}</small>
              </span>
            </li>
          ))}
        </ul>
      </section>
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
  const [leaveDay, setLeaveDay] = useState(localToday);
  const [anniversaryMonth, setAnniversaryMonth] = useState(new Date().getMonth() + 1);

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
        setLeaveDay((current) => leaveDayForWeek(body.data.week.days, current));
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
  const leaveNames = (home?.onLeave ?? [])
    .filter((row) => row.date === leaveDay)
    .map((row) => row.name);
  const leaveDayName = home?.week.days.find((day) => day.date === leaveDay)?.name ?? "this day";
  const anniversaryRows = (home?.anniversaries ?? []).filter(
    (row) => row.month === anniversaryMonth,
  );
  const series = (home?.employees.series ?? []).filter((item) => {
    const lower = item.name.trim().toLowerCase();
    return lower !== "user" && lower !== "employee";
  });
  const chartMax = Math.max(0, ...series.map((item) => item.count));
  const ticks = useMemo(() => axisTicks(chartMax), [chartMax]);
  const axisTop = ticks[0] ?? 1;

  const updates = home?.myUpdates ?? [];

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
        {/* Column 1 - Card 1: Updates */}
        <section className="dash-card dash-updates">
          <div className="dash-card-head">
            <h2>My Updates</h2>
          </div>
          {loadingHome ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading updates…" />
            </div>
          ) : (
            <ul className="dash-updates-list">
              {updates.length ? (
                updates.map((item) => {
                  const iconData = getUpdateIconData(item.text);
                  const IconComponent = iconData.icon;
                  return (
                    <li key={item.id} className="dash-update-item">
                      <div className={`dash-update-icon-box ${iconData.boxClass}`}>
                        <IconComponent size={18} />
                      </div>
                      <div className="dash-update-content">
                        <span className="dash-update-title">
                          {item.text.replace(
                            /Sign in to complete your profile\.?/i,
                            "Complete your profile to finish setup.",
                          )}
                        </span>
                      </div>
                    </li>
                  );
                })
              ) : (
                <li className="dash-empty">Nothing new right now.</li>
              )}
            </ul>
          )}
        </section>

        {/* Column 2 - Card 1: On Leave */}
        <section className="dash-card dash-leave">
          <div className="dash-leave-head">
            <div>
              <h2 className="dash-leave-title">On Leave – {home?.week.title ?? "This week"}</h2>
              <span className="dash-leave-range">
                {home?.week.range ? `(${home.week.range})` : ""}
              </span>
            </div>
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
          </div>
          {loadingHome ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading leave status…" />
            </div>
          ) : leaveNames.length ? (
            <ul className="dash-leave-list">
              {leaveNames.map((name, index) => (
                <li key={`${leaveDay}-${name}-${index}`} className="dash-leave-item">
                  <div className="dash-leave-avatar-placeholder">
                    {name.slice(0, 2).toUpperCase()}
                  </div>
                  <span className="dash-leave-name">{name}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="dash-leave-empty-wrap">
              <div className="dash-leave-empty-icon-box">
                <Calendar size={32} />
              </div>
              <strong className="dash-leave-empty-title">
                No employees on leave for {leaveDayName}.
              </strong>
              <span className="dash-leave-empty-sub">Enjoy a productive day!</span>
            </div>
          )}
        </section>

        {/* Column 3 - Card: My Profile */}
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
                  avatarUrl={profile?.avatarUrl}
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
                    <dt>EMAIL</dt>
                    <dd>{profile?.email || user?.email || "—"}</dd>
                  </div>
                </div>
                {showProfile ? (
                  <>
                    <div className="dash-profile-meta-row">
                      <Briefcase size={16} className="dash-meta-icon" />
                      <div>
                        <dt>LEVEL</dt>
                        <dd>{profile?.salaryGrade?.name || "N/A"}</dd>
                      </div>
                    </div>
                    <div className="dash-profile-meta-row">
                      <Users size={16} className="dash-meta-icon" />
                      <div>
                        <dt>REPORTING MANAGER</dt>
                        <dd>{profile?.reportsTo?.name || "—"}</dd>
                      </div>
                    </div>
                    <div className="dash-profile-meta-row">
                      <FileText size={16} className="dash-meta-icon" />
                      <div>
                        <dt>EMPLOYEE ID</dt>
                        <dd>{profile?.employeeNumber || "—"}</dd>
                      </div>
                    </div>
                    <div className="dash-profile-meta-row">
                      <Calendar size={16} className="dash-meta-icon" />
                      <div>
                        <dt>HIRE DATE</dt>
                        <dd>{formatHire(profile?.joinedOn)}</dd>
                      </div>
                    </div>
                  </>
                ) : null}
              </dl>
            </>
          )}
        </section>

        {/* Column 1 - Card 2: Birthdays */}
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

        {/* Column 2 - Card 2: Employees by Employment Type */}
        <section className="dash-card dash-chart">
          <div className="dash-card-head">
            <h2>Employees</h2>
            <div className="dash-chart-pill">
              <span>Employees</span>
              <span className="dash-chart-sep" aria-hidden>
                |
              </span>
              <strong>{loadingHome ? "…" : (home?.employees.total ?? 0)}</strong>
            </div>
          </div>
          {loadingHome ? (
            <div className="dash-card-loading">
              <LoadingMark label="Loading employee distribution…" />
            </div>
          ) : (
            <>
              <div className="dash-chart-plot">
                <div className="dash-chart-axis">
                  {ticks.map((tick) => (
                    <span key={tick}>{tick}</span>
                  ))}
                </div>
                <div className="dash-bars">
                  {series.map((item, index) => (
                    <div
                      key={item.name}
                      className="dash-bar-col"
                      title={`${item.name}: ${item.count}`}
                    >
                      <div className="dash-bar-track">
                        <span className="dash-bar-tip" aria-hidden>
                          {item.count}
                        </span>
                        <span
                          className={`dash-bar-fill is-${toneFor(index)}`}
                          style={{ height: `${axisTop ? (item.count / axisTop) * 100 : 0}%` }}
                          tabIndex={0}
                          role="img"
                          aria-label={`${item.name}: ${item.count}`}
                          title={`${item.name}: ${item.count}`}
                        />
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
                    <span className={`is-${toneFor(index)}`} />
                    {item.name}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        {/* Column 1 - Card 3: Work Anniversaries */}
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
