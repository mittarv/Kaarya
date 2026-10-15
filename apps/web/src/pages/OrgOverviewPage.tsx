import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Search,
  Shield,
  UserPlus,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { shortDisplayName } from "../lib/display-name";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import { ORG_DATA_EVENT } from "../lib/org-events";
import { rewriteNavRoute } from "../lib/org-routes";
import type {
  AdminOverview,
  AuditEvent,
  AuditListResponse,
  OrgSetupProgress,
  Workspace,
} from "../lib/types";
import LoadingMark from "../ui/LoadingMark";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";
import GuideModal from "../ui/GuideModal";

const DEPT_COLORS = [
  "#3d4fbf",
  "#6d7fe0",
  "#9aa6e8",
  "#7d8aa8",
  "#5c6b8a",
  "#3ecfb2",
  "#8b7cf6",
  "#c4b5fd",
];

const AVATAR_TONES = ["blue", "amber", "green", "violet", "teal", "rose"] as const;

const canSeeSetup = (permissions: string[]) =>
  permissions.some((permission) =>
    ["company.manage", "structure.manage", "roles.manage", "people.invite"].includes(permission),
  );

const readDismissedReminders = (orgId: string): Set<string> => {
  try {
    const raw = localStorage.getItem(`hrms-overview-reminders:${orgId}`);
    if (!raw) {
      return new Set();
    }
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((id) => typeof id === "string"))
      : new Set();
  } catch {
    return new Set();
  }
};

const writeDismissedReminders = (orgId: string, ids: Set<string>) => {
  try {
    localStorage.setItem(`hrms-overview-reminders:${orgId}`, JSON.stringify([...ids]));
  } catch {
    /* ignore quota / private mode */
  }
};

const initialsFromName = (name: string) => {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return (parts[0] || name).slice(0, 2).toUpperCase() || "•";
};

const avatarTone = (name: string) => {
  const code = [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0);
  return AVATAR_TONES[code % AVATAR_TONES.length] ?? "blue";
};

const welcomeDate = (value: Date) =>
  value.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });

const formatActivityTime = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) return time;
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  return formatDmy(date);
};

export default function OrgOverviewPage({ workspace }: { workspace: Workspace }) {
  const { showError } = useAppSnackbar();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const permissions = workspace.permissions || [];
  const isOrgAdmin = workspace.role === "org_admin";
  const seesSetup = isOrgAdmin && canSeeSetup(permissions);
  const canViewAudit = permissions.includes("audit.view");
  const orgRoute = (href?: string) => (href && slug ? rewriteNavRoute(slug, href) : href);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [activity, setActivity] = useState<AuditEvent[]>([]);
  const [activityQuery, setActivityQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState<OrgSetupProgress | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(!seesSetup);
  const [setupOpen, setSetupOpen] = useState(true);
  const [dismissedReminders, setDismissedReminders] = useState(() =>
    readDismissedReminders(workspace.organization.id),
  );
  const [selectedDepartmentId, setSelectedDepartmentId] = useState<string | null>(null);
  const [onboardingDialogOpen, setOnboardingDialogOpen] = useState(false);
  const [onboardingDialogLoading, setOnboardingDialogLoading] = useState(false);
  const [allOnboardingItems, setAllOnboardingItems] = useState<
    Extract<NonNullable<AdminOverview["cards"]["onboarding"]>, { available: true }>["items"]
  >([]);

  const load = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: AdminOverview }>("/api/org/dashboard/overview");
      setData(body.data);
      if (canViewAudit) {
        try {
          const logs = await api<{ success: true; data: AuditListResponse }>(
            "/api/org/audit-logs?page=1&pageSize=4",
          );
          setActivity(logs.data.items);
        } catch {
          setActivity([]);
        }
      } else {
        setActivity([]);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Unable to load dashboard data.");
    } finally {
      setLoading(false);
    }
  }, [canViewAudit, showError]);

  const openOnboardingDialog = async () => {
    setOnboardingDialogOpen(true);
    if ((onboardingCard?.count ?? 0) <= (onboardingCard?.items.length ?? 0)) {
      setAllOnboardingItems(onboardingCard?.items ?? []);
      return;
    }
    setOnboardingDialogLoading(true);
    try {
      const body = await api<{ success: true; data: AdminOverview }>(
        "/api/org/dashboard/overview?includeAllOnboarding=true",
      );
      const onboarding = body.data.cards.onboarding;
      setAllOnboardingItems(onboarding?.available ? onboarding.items : []);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Unable to load onboarding records.");
      setAllOnboardingItems(onboardingCard?.items ?? []);
    } finally {
      setOnboardingDialogLoading(false);
    }
  };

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
    void load();
    void loadSetup();
  }, [load, loadSetup]);

  useEffect(() => {
    const refresh = () => {
      void load();
      void loadSetup();
    };
    window.addEventListener(ORG_DATA_EVENT, refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(ORG_DATA_EVENT, refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [load, loadSetup]);

  const cards = data?.cards;
  const setupInProgress = seesSetup && setupLoaded && Boolean(setup && !setup.complete);
  const setupPending = seesSetup && !setupLoaded;
  const incompleteSteps = useMemo(
    () => (setup?.steps || []).filter((step) => !step.complete),
    [setup],
  );
  const visibleReminderSteps = useMemo(
    () => incompleteSteps.filter((step) => !dismissedReminders.has(step.id)),
    [incompleteSteps, dismissedReminders],
  );
  const showSetupCard = setupInProgress && visibleReminderSteps.length > 0;
  const activityCard = data?.cards.activityLogs.available ? data.cards.activityLogs : null;
  const canSeeActivity =
    permissions.includes("company.manage") ||
    permissions.includes("roles.manage") ||
    permissions.includes("structure.manage") ||
    permissions.includes("structure.view") ||
    permissions.includes("people.edit");
  const showActivity = Boolean(activityCard) || (loading && canSeeActivity);
  const visibleActivity = useMemo(() => {
    const needle = activityQuery.trim().toLowerCase();
    const rows =
      activity.length > 0
        ? activity
        : activityCard?.latest
          ? [
              {
                id: "latest",
                actorName: activityCard.latest.performedBy,
                action: activityCard.latest.action,
                description: activityCard.latest.summary,
                createdAt: activityCard.latest.timestamp,
              } as AuditEvent,
            ]
          : [];
    return needle
      ? rows.filter((row) =>
          [row.actorName, row.description, row.action].some((value) =>
            (value || "").toLowerCase().includes(needle),
          ),
        )
      : rows;
  }, [activity, activityCard, activityQuery]);

  const dismissReminder = (stepId: string) => {
    setDismissedReminders((current) => {
      const next = new Set(current);
      next.add(stepId);
      writeDismissedReminders(workspace.organization.id, next);
      return next;
    });
  };

  if (setupPending) {
    return <LoadingMark label="Loading admin overview…" fullPage showText />;
  }

  const users = cards?.totalUsers.available ? cards.totalUsers : null;
  const approvalsCard = cards?.pendingApprovals?.available ? cards.pendingApprovals : null;
  const leaveCard = cards?.onLeaveToday?.available ? cards.onLeaveToday : null;
  const onboardingCard = cards?.onboarding?.available ? cards.onboarding : null;
  const departmentsCard = cards?.departments?.available ? cards.departments : null;
  const joinersCard = cards?.newJoiners?.available ? cards.newJoiners : null;

  const canSeeUsers = permissions.includes("people.read");
  const canSeeLeave = canSeeUsers || permissions.includes("leave.approve");
  const canSeeApprovals =
    permissions.includes("leave.approve") || permissions.includes("attendance.approve");
  const canSeeOnboarding = permissions.includes("people.invite");

  const showUsersCard = Boolean(users) || (loading && canSeeUsers);
  const showLeaveCard = Boolean(leaveCard) || (loading && canSeeLeave);
  const showApprovalsCard = Boolean(approvalsCard) || (loading && canSeeApprovals);
  const showOnboardingCard = Boolean(onboardingCard) || (loading && canSeeOnboarding);
  const showDepartments = Boolean(departmentsCard) || (loading && canSeeUsers);
  const showJoiners = Boolean(joinersCard) || (loading && canSeeUsers);

  const welcomeName = (data?.greetingName || "there").trim().split(/\s+/)[0] || "there";

  const quickActions = [
    permissions.includes("people.read") ||
    permissions.includes("people.invite") ||
    permissions.includes("people.edit")
      ? {
          to: orgPath(slug, "people"),
          label: "People",
          icon: Users,
        }
      : null,
    permissions.includes("leave.approve") ||
    permissions.includes("leave.edit") ||
    permissions.includes("leave.adjust") ||
    permissions.includes("attendance.approve") ||
    permissions.includes("attendance.correct") ||
    permissions.includes("attendance.configure")
      ? {
          to: orgPath(slug, "leave"),
          label: "Leave & Attendance",
          icon: CalendarDays,
        }
      : null,
    permissions.includes("roles.manage")
      ? {
          to: orgPath(slug, "access"),
          label: "Access & Permissions",
          icon: Shield,
        }
      : null,
    permissions.includes("people.invite")
      ? {
          to: `${orgPath(slug, "people")}?invite=1`,
          label: "Onboard Employee",
          icon: UserPlus,
        }
      : null,
  ].filter((row): row is { to: string; label: string; icon: typeof Users } => Boolean(row));

  const departmentItems = departmentsCard?.items ?? [];
  const selectedDepartment =
    departmentItems.find((item) => item.id === selectedDepartmentId) ?? null;

  return (
    <div className="overview-page">
      <header className="overview-page-head">
        <div className="overview-page-title-row">
          <div>
            <h1>Welcome, {welcomeName}!</h1>
            <p className="overview-page-subtitle">
              Here&apos;s your workforce overview for today. Review employee activity, monitor
              pending approvals and get a quick view of your organisation.
            </p>
          </div>
          <p className="overview-page-date">{welcomeDate(new Date())}</p>
        </div>
      </header>

      {showSetupCard && setup ? (
        <section className={`overview-setup${setupOpen ? " is-open" : ""}`}>
          <div className="overview-setup-top">
            <button
              type="button"
              className="overview-setup-toggle"
              aria-expanded={setupOpen}
              onClick={() => setSetupOpen((open) => !open)}
            >
              <CheckCircle2 size={20} aria-hidden />
              <h2>Complete Entity setup</h2>
              <ChevronDown size={16} className="overview-setup-chevron" aria-hidden />
            </button>
          </div>
          <div className="overview-setup-body">
            <div className="overview-setup-body-inner">
              <OrgSetupChecklist
                orgSlug={slug}
                progress={setup}
                visibleSteps={visibleReminderSteps}
                onDismissStep={dismissReminder}
              />
            </div>
          </div>
        </section>
      ) : null}

      <section className="overview-metrics" aria-busy={loading}>
        {showUsersCard ? (
          <StatCard
            title="Total Employees"
            value={users?.total ?? 0}
            loading={loading && !users}
            href={users?.href ? orgRoute(users.href) : orgPath(slug, "people")}
            tone="blue"
            icon={<Users size={16} />}
            support="Active employees"
          />
        ) : null}
        {showLeaveCard ? (
          <StatCard
            title="On Leave Today"
            value={leaveCard?.count ?? 0}
            loading={loading && !leaveCard}
            href={leaveCard?.href ? orgRoute(leaveCard.href) : orgPath(slug, "leave")}
            tone="green"
            icon={<CalendarDays size={16} />}
            support="Employees on approved leave today"
          />
        ) : null}
        {showApprovalsCard ? (
          <StatCard
            title="Pending Approvals"
            value={approvalsCard?.count ?? 0}
            loading={loading && !approvalsCard}
            href={approvalsCard?.href ? orgRoute(approvalsCard.href) : orgPath(slug, "approvals")}
            tone="amber"
            icon={<ClipboardList size={16} />}
            support="Requests awaiting review"
            showArrow
          />
        ) : null}
        {showOnboardingCard ? (
          <StatCard
            title="Onboarding in Progress"
            value={onboardingCard?.count ?? 0}
            loading={loading && !onboardingCard}
            href={
              onboardingCard?.href
                ? orgRoute(onboardingCard.href)
                : `${orgPath(slug, "people")}?roster=onboarding`
            }
            tone="violet"
            icon={<UserPlus size={16} />}
            support="Employees completing onboarding"
            showArrow
          />
        ) : null}
      </section>

      {showOnboardingCard || showDepartments ? (
        <section className="overview-split">
          {showOnboardingCard ? (
            <article className="overview-panel overview-onboarding-panel">
              <div className="overview-panel-head">
                <div className="overview-panel-title">
                  <h2>Onboarding in Progress</h2>
                </div>
                {(onboardingCard?.count ?? 0) > 3 ? (
                  <button
                    type="button"
                    className="overview-view-all"
                    onClick={() => void openOnboardingDialog()}
                  >
                    View all <ArrowRight size={14} aria-hidden />
                  </button>
                ) : null}
              </div>
              {loading && !onboardingCard ? (
                <LoadingMark label="Loading onboarding" />
              ) : onboardingCard?.items.length ? (
                <ul className="overview-onboard-list">
                  {onboardingCard.items.slice(0, 3).map((person) => (
                    <li key={person.id}>
                      <Link
                        className="overview-onboard-row"
                        to={orgRoute(person.href) || person.href}
                      >
                        <span
                          className={`overview-person-avatar tone-${avatarTone(person.name)}`}
                          aria-hidden
                        >
                          {initialsFromName(person.name)}
                        </span>
                        <div className="overview-onboard-copy">
                          <div className="overview-onboard-line">
                            <p className="overview-person-name">{person.name}</p>
                            <time dateTime={person.date}>{formatDmy(person.date)}</time>
                          </div>
                          <p className="overview-person-meta">
                            {person.role}
                            {person.department ? ` · ${person.department}` : ""}
                          </p>
                          <div className="overview-onboard-progress">
                            <span className="overview-progress-track" aria-hidden>
                              <span
                                style={{ width: `${Math.min(100, Math.max(person.progress, 0))}%` }}
                              />
                            </span>
                            <span className="overview-onboard-status">{person.status}</span>
                          </div>
                        </div>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">No employees are onboarding right now.</p>
              )}
            </article>
          ) : null}

          {showDepartments ? (
            <article className="overview-panel overview-department-panel">
              <div className="overview-panel-head">
                <div>
                  <h2>Department Distribution</h2>
                  <p className="overview-panel-subtitle">Employee count by department</p>
                </div>
              </div>
              {loading && !departmentsCard ? (
                <LoadingMark label="Loading departments" />
              ) : departmentItems.length ? (
                <DepartmentChart
                  total={departmentsCard?.total ?? 0}
                  items={departmentItems}
                  selectedId={selectedDepartment?.id ?? null}
                  onSelect={(id) =>
                    setSelectedDepartmentId((current) => (current === id ? null : id))
                  }
                />
              ) : (
                <p className="hint">No department data yet.</p>
              )}
            </article>
          ) : null}
        </section>
      ) : null}

      {showJoiners || quickActions.length ? (
        <section className="overview-split">
          {showJoiners ? (
            <article className="overview-panel">
              <div className="overview-panel-head">
                <div className="overview-panel-title">
                  <h2>New Joiners This Month</h2>
                  <span className="overview-count-badge">{joinersCard?.count ?? 0}</span>
                </div>
                <Link
                  className="overview-view-all"
                  to={
                    joinersCard?.href
                      ? orgRoute(joinersCard.href) || orgPath(slug, "people")
                      : orgPath(slug, "people")
                  }
                >
                  View all <ArrowRight size={14} aria-hidden />
                </Link>
              </div>
              {loading && !joinersCard ? (
                <LoadingMark label="Loading new joiners" />
              ) : joinersCard?.items.length ? (
                <ul className="overview-joiner-grid">
                  {joinersCard.items.map((person) => (
                    <li key={person.id}>
                      <Link
                        className="overview-joiner-card"
                        to={orgRoute(person.href) || person.href}
                      >
                        <span
                          className={`overview-person-avatar tone-${avatarTone(person.name)}`}
                          aria-hidden
                        >
                          {initialsFromName(person.name)}
                        </span>
                        <span className="overview-joiner-copy">
                          <span className="overview-person-name">{person.name}</span>
                          <span className="overview-person-meta">{person.title}</span>
                          <span className="overview-joiner-date">
                            Joined {formatDmy(person.joinedOn)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">No one joined this month.</p>
              )}
            </article>
          ) : null}

          {quickActions.length ? (
            <article className="overview-panel">
              <div className="overview-panel-head">
                <h2>Quick Actions</h2>
              </div>
              <div className="overview-quick-grid">
                {quickActions.map((action) => {
                  const ActionIcon = action.icon;
                  return (
                    <Link key={action.label} className="overview-quick-link" to={action.to}>
                      <span className="overview-quick-icon" aria-hidden>
                        <ActionIcon size={18} />
                      </span>
                      <span className="overview-quick-label">{action.label}</span>
                      <ChevronRight size={16} className="overview-quick-chevron" aria-hidden />
                    </Link>
                  );
                })}
              </div>
            </article>
          ) : null}
        </section>
      ) : null}

      {showActivity ? (
        <section className="overview-split">
          <article className="overview-panel overview-activity-panel">
            <div className="overview-panel-head">
              <div>
                <h2>Recent activity</h2>
                <p className="overview-panel-subtitle">Latest updates across the system</p>
              </div>
              {canViewAudit ? (
                <Link className="overview-view-all" to={orgPath(slug, "audit")}>
                  All activity <ArrowRight size={14} aria-hidden />
                </Link>
              ) : null}
            </div>
            {canViewAudit || activityCard ? (
              <label className="overview-search">
                <Search size={16} aria-hidden />
                <span className="sr-only">Search activity</span>
                <input
                  value={activityQuery}
                  onChange={(event) => setActivityQuery(event.target.value)}
                  placeholder="Search activity..."
                />
              </label>
            ) : null}
            {loading ? (
              <LoadingMark label="Loading activity" />
            ) : visibleActivity.length ? (
              <ul className="overview-activity overview-activity-list">
                {visibleActivity.slice(0, 4).map((row) => (
                  <li key={row.id} className="overview-activity-item">
                    <div className="overview-activity-item-main">
                      <span className="overview-activity-avatar" aria-hidden>
                        {initialsFromName(row.actorName || "User")}
                      </span>
                      <p className="overview-activity-desc">
                        {row.description ||
                          `${shortDisplayName(row.actorName)} ${row.action?.replace(/[._]/g, " ") || "updated a record"}`}
                      </p>
                    </div>
                    <time className="overview-activity-time" dateTime={row.createdAt}>
                      {formatActivityTime(row.createdAt)}
                    </time>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">
                {activityQuery.trim() ? "No matching activity." : "No recent activity."}
              </p>
            )}
          </article>
        </section>
      ) : null}
      {onboardingDialogOpen ? (
        <GuideModal
          title="Onboarding in Progress"
          onClose={() => setOnboardingDialogOpen(false)}
          confirmLabel={null}
          className="guide-modal-wide"
        >
          <div className="overview-onboarding-dialog">
            {onboardingDialogLoading ? (
              <LoadingMark label="Loading onboarding records" />
            ) : allOnboardingItems.length ? (
              <ul className="overview-onboard-list">
                {allOnboardingItems.map((person) => (
                  <li key={person.id}>
                    <Link
                      className="overview-onboard-row"
                      to={orgRoute(person.href) || person.href}
                      onClick={() => setOnboardingDialogOpen(false)}
                    >
                      <span
                        className={`overview-person-avatar tone-${avatarTone(person.name)}`}
                        aria-hidden
                      >
                        {initialsFromName(person.name)}
                      </span>
                      <div className="overview-onboard-copy">
                        <div className="overview-onboard-line">
                          <p className="overview-person-name">{person.name}</p>
                          <time dateTime={person.date}>{formatDmy(person.date)}</time>
                        </div>
                        <p className="overview-person-meta">
                          {person.role}
                          {person.department ? ` · ${person.department}` : ""}
                        </p>
                        <div className="overview-onboard-progress">
                          <span className="overview-progress-track" aria-hidden>
                            <span
                              style={{ width: `${Math.min(100, Math.max(person.progress, 0))}%` }}
                            />
                          </span>
                          <span className="overview-onboard-status">{person.status}</span>
                        </div>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="hint">No employees are onboarding right now.</p>
            )}
          </div>
        </GuideModal>
      ) : null}
    </div>
  );
}

function StatCard({
  title,
  value,
  support,
  href,
  loading,
  tone,
  icon,
  showArrow = false,
}: {
  title: string;
  value: number;
  support: string;
  href?: string;
  loading: boolean;
  tone: "blue" | "green" | "amber" | "violet";
  icon: React.ReactNode;
  showArrow?: boolean;
}) {
  const body = (
    <>
      <div className="overview-stat-top">
        <span className={`overview-stat-icon tone-${tone}`}>{icon}</span>
        {showArrow && href ? (
          <ArrowRight size={16} className="overview-stat-arrow" aria-hidden />
        ) : null}
      </div>
      <p className="overview-stat-label">{title}</p>
      {loading ? (
        <div className="overview-skeleton" aria-hidden>
          <span />
        </div>
      ) : (
        <p className="overview-stat-value">{value.toLocaleString()}</p>
      )}
      <p className="overview-stat-support">{support}</p>
    </>
  );

  if (href) {
    return (
      <Link className="overview-stat-card" to={href}>
        {body}
      </Link>
    );
  }
  return <article className="overview-stat-card">{body}</article>;
}

function DepartmentChart({
  total,
  items,
  selectedId,
  onSelect,
}: {
  total: number;
  items: Array<{ id: string; name: string; count: number }>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const gap = items.length > 1 ? 4 : 0;
  let cursor = 0;
  const segments = items.map((item, index) => {
    const share = total > 0 ? (item.count / total) * circumference : 0;
    const length = Math.max(0, share - gap);
    const segment = {
      ...item,
      color: DEPT_COLORS[index % DEPT_COLORS.length] ?? DEPT_COLORS[0]!,
      length,
      offset: cursor,
    };
    cursor += share;
    return segment;
  });
  const selected = segments.find((item) => item.id === selectedId) ?? null;
  const centerValue = selected ? selected.count : total;
  const centerLabel = selected ? selected.name : "Employees";

  return (
    <div className="overview-dept">
      <div className="overview-donut-wrap">
        <svg
          className={`overview-donut${selectedId ? " is-filtered" : ""}`}
          viewBox="0 0 120 120"
          aria-hidden
        >
          <circle className="overview-donut-track" cx="60" cy="60" r={radius} />
          {segments.map((segment) => {
            const hidden = Boolean(selectedId) && selectedId !== segment.id;
            return (
              <circle
                key={segment.id}
                cx="60"
                cy="60"
                r={radius}
                stroke={hidden ? "transparent" : segment.color}
                strokeDasharray={`${segment.length} ${circumference}`}
                strokeDashoffset={-segment.offset}
              />
            );
          })}
        </svg>
        <div className="overview-donut-center">
          <strong>{centerValue.toLocaleString()}</strong>
          <span>{centerLabel}</span>
        </div>
      </div>
      <ul className="overview-dept-legend">
        {segments.map((segment) => {
          const active = selectedId === segment.id;
          const dimmed = Boolean(selectedId) && !active;
          return (
            <li key={segment.id}>
              <button
                type="button"
                className={`overview-dept-legend-btn${active ? " is-active" : ""}${dimmed ? " is-dimmed" : ""}`}
                aria-pressed={active}
                onClick={() => onSelect(segment.id)}
              >
                <span
                  className="overview-dept-swatch"
                  style={{ background: segment.color }}
                  aria-hidden
                />
                <span className="overview-dept-name">{segment.name}</span>
                <span className="overview-dept-count">{segment.count.toLocaleString()}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
