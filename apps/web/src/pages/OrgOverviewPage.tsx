import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, ChevronDown, ChevronRight, Search } from "lucide-react";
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

const setupDismissKey = (orgId: string) => `hrms-overview-setup-dismissed:${orgId}`;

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

const integrationHref = (id: string, fallback?: string) => {
  if (id === "google") {
    return "company";
  }
  if (id === "smtp") {
    return "settings";
  }
  return fallback?.replace(/^\/app\/?/, "") || "company";
};

export default function OrgOverviewPage({ workspace }: { workspace: Workspace }) {
  const { showError, showSuccess } = useAppSnackbar();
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
  const [accessReviewBusy, setAccessReviewBusy] = useState(false);
  const [setupOpen, setSetupOpen] = useState(true);
  const [setupDismissed, setSetupDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(setupDismissKey(workspace.organization.id)) === "1";
    } catch {
      return false;
    }
  });
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);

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
      setUpdatedAt(new Date());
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

  const markAccessReviewed = async () => {
    if (!permissions.includes("roles.manage")) {
      return;
    }
    setAccessReviewBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: OrgSetupProgress }>(
        "/api/org/setup-progress/access-reviewed",
        { method: "POST" },
      );
      setSetup(body.data);
      showSuccess(body.message);
      void load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setAccessReviewBusy(false);
    }
  };

  const cards = data?.cards;
  const setupInProgress = seesSetup && setupLoaded && Boolean(setup && !setup.complete);
  const setupPending = seesSetup && !setupLoaded;
  const showSetupCard = setupInProgress && !setupDismissed;
  const roleLabel =
    workspace.access?.roleDetail.name || (isOrgAdmin ? "Organization admin" : workspace.role);
  const orgName = workspace.organization.name;

  const statusLabel = useMemo(() => {
    const integrations = cards?.integrations;
    if (!integrations || integrations.available === false) {
      return null;
    }
    if (integrations.actionRequired > 0) {
      return "Action required";
    }
    if (integrations.disconnected > 0) {
      return "Some integrations disconnected";
    }
    if (integrations.connected > 0) {
      return "All systems operational";
    }
    return null;
  }, [cards]);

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

  const dismissSetup = () => {
    setSetupDismissed(true);
    try {
      sessionStorage.setItem(setupDismissKey(workspace.organization.id), "1");
    } catch {
      /* ignore */
    }
  };

  if (setupPending) {
    return <LoadingMark label="Loading admin overview…" fullPage showText />;
  }

  const users = cards?.totalUsers.available ? cards.totalUsers : null;
  const pending = cards?.pendingActions;
  const activityCard = cards?.activityLogs.available ? cards.activityLogs : null;
  const jobTitles = workspace.stats.designations;
  const departments = workspace.stats.departments;

  const quickActions = [
    permissions.includes("people.invite")
      ? { to: orgPath(slug, "people"), label: "Invite team member" }
      : permissions.includes("people.read")
        ? { to: orgPath(slug, "people"), label: "View people" }
        : null,
    permissions.includes("roles.manage")
      ? { to: orgPath(slug, "access"), label: "Manage roles" }
      : null,
    setupInProgress && setup?.nextStep
      ? { to: orgRoute(setup.nextStep.href) || orgPath(slug, "overview"), label: "Continue setup" }
      : permissions.includes("company.read") || permissions.includes("company.manage")
        ? { to: orgPath(slug, "company"), label: "Open company" }
        : null,
  ].filter((row): row is { to: string; label: string } => Boolean(row));

  return (
    <div className="overview-page">
      <header className="overview-page-head">
        <p className="overview-breadcrumb">
          <span>Admin</span>
          <ChevronRight size={16} aria-hidden />
          <span>Overview</span>
        </p>
        <div className="overview-page-title-row">
          <div>
            <h1>Overview</h1>
            <p className="lede">
              {orgName} · {roleLabel}
            </p>
          </div>
          <p className="overview-page-meta">
            {statusLabel ? `${statusLabel} · ` : null}
            {updatedAt
              ? `Updated ${updatedAt.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
              : loading
                ? "Updating…"
                : null}
          </p>
        </div>
      </header>

      {showSetupCard && setup ? (
        <section className={`overview-setup${setupOpen ? " is-open" : ""}`}>
          <div className="overview-setup-top">
            <div className="overview-setup-copy">
              <CheckCircle2 size={20} aria-hidden />
              <h2>
                Finish setting up your organization — {setup.completedCount}/{setup.totalCount} done
              </h2>
            </div>
            <button
              type="button"
              className="overview-icon-btn"
              aria-expanded={setupOpen}
              aria-label={setupOpen ? "Collapse setup" : "Expand setup"}
              onClick={() => setSetupOpen((open) => !open)}
            >
              <ChevronDown size={16} />
            </button>
          </div>
          <div
            className="overview-setup-bar"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={setup.totalCount}
            aria-valuenow={setup.completedCount}
          >
            <span
              style={{
                width: `${setup.totalCount ? (setup.completedCount / setup.totalCount) * 100 : 0}%`,
              }}
            />
          </div>
          <div className="overview-setup-foot">
            <p>
              {setup.nextStep
                ? setup.totalCount - setup.completedCount === 1
                  ? `One step left: ${setup.nextStep.title}`
                  : `Next: ${setup.nextStep.title}`
                : "Finish the remaining setup steps."}
            </p>
            <button type="button" className="overview-text-btn" onClick={dismissSetup}>
              Dismiss
            </button>
          </div>
          <div className="overview-setup-body">
            <div className="overview-setup-body-inner">
              <OrgSetupChecklist
                orgSlug={slug}
                progress={setup}
                compact
                onMarkAccessReviewed={
                  permissions.includes("roles.manage") ? () => void markAccessReviewed() : undefined
                }
                accessReviewBusy={accessReviewBusy}
              />
            </div>
          </div>
        </section>
      ) : null}

      <section className="overview-metrics" aria-busy={loading}>
        {users ? (
          <MetricCard
            title="Total users"
            value={users.total}
            loading={loading}
            href={orgRoute(users.href)}
            support={
              users.total === 0
                ? "No people added yet"
                : [
                    `${users.active.toLocaleString()} active`,
                    users.inactive ? `${users.inactive.toLocaleString()} on leave` : null,
                    users.deactivated ? `${users.deactivated.toLocaleString()} deactivated` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")
            }
          />
        ) : null}

        {pending ? (
          <MetricCard
            title="Pending actions"
            value={pending.count}
            loading={loading}
            href={
              pending.count > 0 && pending.breakdown[0]?.href
                ? orgRoute(pending.breakdown[0].href)
                : pending.count > 0
                  ? orgPath(slug, "overview")
                  : undefined
            }
            support={
              pending.count === 0
                ? "You're all caught up"
                : pending.breakdown[0]
                  ? pending.breakdown[0].label
                  : "Setup steps still open"
            }
          />
        ) : null}

        {activityCard ? (
          <MetricCard
            title="Activity today"
            value={activityCard.todayCount}
            loading={loading}
            href={canViewAudit ? orgPath(slug, "audit") : undefined}
            support={
              activityCard.todayCount === 0
                ? "No activity yet today"
                : "From this organization's log"
            }
          />
        ) : null}

        {permissions.includes("structure.view") || permissions.includes("structure.manage") ? (
          <MetricCard
            title="Job titles"
            value={jobTitles}
            loading={false}
            href={orgPath(slug, "structure")}
            support={
              jobTitles === 0
                ? "None created yet"
                : `${departments.toLocaleString()} ${departments === 1 ? "department" : "departments"}`
            }
          />
        ) : null}
      </section>

      <section className="overview-lower">
        <article className="overview-panel">
          <div className="overview-panel-head">
            <h2>Recent activity</h2>
            {canViewAudit ? (
              <Link className="overview-ghost-btn" to={orgPath(slug, "audit")}>
                All activity
                <ArrowRight size={16} aria-hidden />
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
                placeholder="Search activity…"
              />
            </label>
          ) : null}
          {loading ? (
            <LoadingMark label="Loading activity" />
          ) : visibleActivity.length ? (
            <ul className="overview-activity">
              {visibleActivity.map((row) => (
                <li key={row.id}>
                  <span className="overview-activity-avatar" aria-hidden>
                    {initialsFromName(row.actorName || "User")}
                  </span>
                  <p>
                    {row.description ||
                      `${shortDisplayName(row.actorName)} ${row.action?.replace(/[._]/g, " ") || "updated a record"}`}
                  </p>
                  <time dateTime={row.createdAt}>{formatActivityTime(row.createdAt)}</time>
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
          {cards?.integrations.available ? (
            <article className="overview-panel">
              <h2>Integrations</h2>
              {cards.integrations.items.length ? (
                <ul className="overview-integrations">
                  {cards.integrations.items.map((item) => (
                    <li key={item.id}>
                      <Link to={orgPath(slug, integrationHref(item.id, item.href))}>
                        {item.name}
                      </Link>
                      <span className={`overview-badge is-${item.status.toLowerCase()}`}>
                        {item.status === "CONNECTED"
                          ? "Connected"
                          : item.status === "ACTION_REQUIRED"
                            ? "Action required"
                            : "Disconnected"}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">No integrations configured.</p>
              )}
            </article>
          ) : null}

          {quickActions.length ? (
            <article className="overview-panel">
              <h2>Quick actions</h2>
              <div className="overview-actions">
                {quickActions.map((action) => (
                  <Link key={action.to} className="overview-action" to={action.to}>
                    <span>{action.label}</span>
                    <ArrowRight size={16} aria-hidden />
                  </Link>
                ))}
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
}: {
  title: string;
  value: number;
  support: string;
  href?: string;
  loading: boolean;
}) {
  const body = (
    <>
      <p className="overview-metric-label">{title}</p>
      {loading ? (
        <div className="overview-skeleton" aria-hidden>
          <span />
          <span />
        </div>
      ) : (
        <>
          <p className="overview-metric">{value.toLocaleString()}</p>
          <p className="overview-support">{support}</p>
        </>
      )}
      {href ? (
        <span className="overview-card-action">
          View all <ArrowRight size={16} aria-hidden />
        </span>
      ) : null}
    </>
  );

  if (href) {
    return (
      <Link className="overview-metric-card" to={href}>
        {body}
      </Link>
    );
  }

  return <article className="overview-metric-card is-static">{body}</article>;
}
