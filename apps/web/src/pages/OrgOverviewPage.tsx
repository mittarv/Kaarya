import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Home,
  Search,
  Shield,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { shortDisplayName } from "../lib/display-name";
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

const formatActivityTime = (iso: string) => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  const now = new Date();
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === now.toDateString()) {
    return time;
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return `Yesterday, ${time}`;
  }
  return date.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const body = await api<{ success: true; data: AdminOverview }>("/api/org/dashboard/overview");
      setData(body.data);
      if (canViewAudit) {
        try {
          const logs = await api<{ success: true; data: AuditListResponse }>(
            "/api/org/audit-logs?page=1&pageSize=8",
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

  const visibleActivity = useMemo(() => {
    const needle = activityQuery.trim().toLowerCase();
    const rows =
      activity.length > 0
        ? activity
        : cards?.activityLogs.available && cards.activityLogs.latest
          ? [
              {
                id: "latest",
                actorName: cards.activityLogs.latest.performedBy,
                description: cards.activityLogs.latest.summary,
                createdAt: cards.activityLogs.latest.timestamp,
              } as AuditEvent,
            ]
          : [];
    if (!needle) {
      return rows;
    }
    return rows.filter((row) =>
      [row.actorName, row.description, row.action].some((value) =>
        (value || "").toLowerCase().includes(needle),
      ),
    );
  }, [activity, activityQuery, cards]);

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
  const pending = cards?.pendingActions.available ? cards.pendingActions : null;
  const activityCard = cards?.activityLogs.available ? cards.activityLogs : null;

  const canSeeUsers = permissions.includes("people.read");
  const canSeePending =
    seesSetup ||
    permissions.includes("company.manage") ||
    permissions.includes("roles.manage") ||
    permissions.includes("settings.manage");
  const canSeeActivity =
    permissions.includes("audit.view") ||
    permissions.includes("company.manage") ||
    permissions.includes("roles.manage") ||
    permissions.includes("structure.manage") ||
    permissions.includes("structure.view") ||
    permissions.includes("people.edit");

  const pendingSectionHref = useMemo(() => {
    // 1. Check setup progress from /api/org/setup-progress
    const firstIncomplete = setup?.steps.find((step) => !step.complete);
    if (firstIncomplete) {
      if (firstIncomplete.id === "entity_registered_office") {
        const isDetailsMissing = firstIncomplete.missingFields?.some((f) =>
          f.toLowerCase().includes("name"),
        );
        const section = isDetailsMissing ? "details" : "addresses";
        return orgPath(slug, `company?setup=entity&section=${section}`);
      }
      return orgRoute(firstIncomplete.href) || orgPath(slug, "overview");
    }

    // 2. Check dashboard cards pendingActions breakdown
    if (pending?.breakdown && pending.breakdown.length > 0) {
      const first = pending.breakdown[0]!;
      if (first.label?.toLowerCase().includes("entity") || first.href?.includes("company")) {
        return orgPath(slug, "company?setup=entity&section=addresses");
      }
      return orgRoute(first.href) || orgPath(slug, "overview");
    }

    // 3. Fallback if setup in progress
    if (setupInProgress) {
      return orgPath(slug, "company?setup=entity&section=addresses");
    }

    return orgPath(slug, "overview");
  }, [setup, pending, setupInProgress, slug]);

  const pendingCount = pending?.count ?? (setup ? incompleteSteps.length : 0);
  const pendingSupport =
    pendingCount === 0
      ? "You're all caught up"
      : (incompleteSteps[0]?.title ?? pending?.breakdown?.[0]?.label ?? "Complete entity details");

  const usersTotal = users?.total ?? 0;
  const usersSupport =
    !users || users.total === 0
      ? "No people added yet"
      : [
          `${users.active.toLocaleString()} active`,
          users.inactive ? `${users.inactive.toLocaleString()} on leave` : null,
          users.deactivated ? `${users.deactivated.toLocaleString()} deactivated` : null,
        ]
          .filter(Boolean)
          .join(" · ");

  const activityCount = activityCard?.todayCount ?? 0;
  const activitySupport =
    !activityCard || activityCount === 0 ? "No activity yet today" : "From this entity's log";

  const quickActions = [
    permissions.includes("people.invite")
      ? {
          to: orgPath(slug, "people"),
          label: "Invite team member",
          description: "Add new users to your organization",
          tone: "blue" as const,
          icon: UserPlus,
        }
      : permissions.includes("people.read")
        ? {
            to: orgPath(slug, "people"),
            label: "View people",
            description: "Browse members of your organization",
            tone: "blue" as const,
            icon: Users,
          }
        : null,
    permissions.includes("roles.manage")
      ? {
          to: orgPath(slug, "access"),
          label: "Manage roles",
          description: "Configure permissions and access",
          tone: "green" as const,
          icon: Shield,
        }
      : null,
    setupInProgress && visibleReminderSteps[0]
      ? {
          to: orgRoute(visibleReminderSteps[0].href) || orgPath(slug, "overview"),
          label: "Continue setup",
          description: "Complete remaining setup tasks",
          tone: "purple" as const,
          icon: Home,
        }
      : permissions.includes("company.read") || permissions.includes("company.manage")
        ? {
            to: orgPath(slug, "company"),
            label: "Open entity",
            description: "View and manage your entity",
            tone: "purple" as const,
            icon: Home,
          }
        : null,
  ].filter(
    (
      row,
    ): row is {
      to: string;
      label: string;
      description: string;
      tone: "blue" | "green" | "purple";
      icon: typeof UserPlus;
    } => Boolean(row),
  );

  return (
    <div className="overview-page">
      <header className="overview-page-head">
        <div className="overview-page-title-row">
          <div>
            <h1>Overview</h1>
            <p className="overview-page-subtitle">
              Get a quick view of your organization&apos;s activity, users, and key actions
            </p>
          </div>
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
        {canSeeUsers || users ? (
          <MetricCard
            title="Total Users"
            value={usersTotal}
            loading={loading}
            href={users?.href ? orgRoute(users.href) : orgPath(slug, "people")}
            tone="blue"
            badgeIcon={<Users size={15} />}
            watermark={
              <svg
                className="overview-card-watermark tone-blue"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
              </svg>
            }
            support={usersSupport}
          />
        ) : null}

        {canSeePending || pending ? (
          <MetricCard
            title="Pending actions"
            value={pendingCount}
            loading={loading}
            href={pendingSectionHref}
            tone="amber"
            badgeIcon={<Clock size={15} />}
            watermark={
              <svg
                className="overview-card-watermark tone-amber"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <path d="M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z" />
              </svg>
            }
            support={pendingSupport}
          />
        ) : null}

        {canSeeActivity || activityCard ? (
          <MetricCard
            title="Activity today"
            value={activityCount}
            loading={loading}
            href={canViewAudit ? orgPath(slug, "audit") : undefined}
            tone="green"
            badgeIcon={<TrendingUp size={15} />}
            watermark={
              <svg
                className="overview-card-watermark tone-green"
                viewBox="0 0 24 24"
                fill="currentColor"
              >
                <rect x="4" y="13" width="3.5" height="8" rx="1" />
                <rect x="10.25" y="7" width="3.5" height="14" rx="1" />
                <rect x="16.5" y="10" width="3.5" height="11" rx="1" />
              </svg>
            }
            support={activitySupport}
          />
        ) : null}
      </section>

      <section className="overview-lower">
        <article className="overview-panel overview-activity-panel">
          <div className="overview-panel-head">
            <div>
              <h2>Recent activity</h2>
              <p className="overview-panel-subtitle">Latest updates across the system</p>
            </div>
            {canViewAudit ? (
              <Link className="overview-dark-pill-btn" to={orgPath(slug, "audit")}>
                All activity
                <ArrowRight size={14} aria-hidden />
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
              {visibleActivity.map((row) => (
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

        <div className="overview-side">
          {quickActions.length ? (
            <article className="overview-panel overview-actions-panel">
              <div className="overview-panel-head">
                <div>
                  <h2>Quick actions</h2>
                  <p className="overview-panel-subtitle">Common tasks for administrators</p>
                </div>
              </div>
              <div className="overview-actions-list">
                {quickActions.map((action) => {
                  const ActionIcon = action.icon;
                  return (
                    <Link key={action.to} className="overview-action-card group" to={action.to}>
                      <div className="overview-action-card-left">
                        <div className={`overview-action-icon-box tone-${action.tone}`}>
                          <ActionIcon size={18} aria-hidden />
                        </div>
                        <div className="overview-action-text">
                          <p className="overview-action-title">{action.label}</p>
                          <p className="overview-action-desc">{action.description}</p>
                        </div>
                      </div>
                      <ChevronRight size={18} className="overview-action-arrow" aria-hidden />
                    </Link>
                  );
                })}
              </div>
            </article>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function MetricCard({
  title,
  value,
  support,
  href,
  loading,
  tone,
  badgeIcon,
  watermark,
}: {
  title: string;
  value: number;
  support: string;
  href?: string;
  loading: boolean;
  tone: "blue" | "amber" | "green" | "purple";
  badgeIcon: React.ReactNode;
  watermark?: React.ReactNode;
}) {
  const body = (
    <>
      <div className={`overview-metric-badge tone-${tone}`}>
        <span className="overview-metric-badge-icon">{badgeIcon}</span>
        <span className="overview-metric-label">{title}</span>
      </div>
      {loading ? (
        <div className="overview-skeleton" aria-hidden>
          <span />
          <span />
        </div>
      ) : (
        <div className="overview-metric-values">
          <p className="overview-metric">{value.toLocaleString()}</p>
          <p className="overview-support">{support}</p>
        </div>
      )}
      <div className="overview-card-foot">
        {href ? (
          <span className={`overview-card-action tone-${tone}`}>
            View all <ArrowRight size={14} aria-hidden />
          </span>
        ) : (
          <span />
        )}
        {watermark ? <div className="overview-watermark-wrap">{watermark}</div> : null}
      </div>
    </>
  );

  if (href) {
    return (
      <Link className={`overview-metric-card tone-${tone}`} to={href}>
        {body}
      </Link>
    );
  }

  return <article className={`overview-metric-card tone-${tone} is-static`}>{body}</article>;
}
