import { useCallback, useEffect, useState, type ReactNode } from "react";
import { RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { shortDisplayName } from "../lib/display-name";
import { orgPath } from "../lib/paths";
import { ORG_DATA_EVENT } from "../lib/org-events";
import { rewriteNavRoute } from "../lib/org-routes";
import type { AdminOverview, OrgSetupProgress, Workspace } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import OrgSetupChecklist from "../ui/OrgSetupChecklist";

const canSeeSetup = (permissions: string[]) =>
  permissions.some((permission) =>
    [
      "company.manage",
      "company.read",
      "structure.manage",
      "roles.manage",
      "people.invite",
      "people.read",
    ].includes(permission),
  );

const greetingFor = (date = new Date()) => {
  const hour = date.getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
};

const relativeTime = (iso: string) => {
  const diffMs = Date.now() - new Date(iso).getTime();
  const minutes = Math.round(diffMs / 60_000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
};

export default function OrgOverviewPage({ workspace }: { workspace: Workspace }) {
  const { showError, showSuccess } = useAppSnackbar();
  const slug = workspace.organization.slug || orgSlugFromUser(readUser()) || "";
  const permissions = workspace.permissions || [];
  const isOrgAdmin = workspace.role === "org_admin";
  const seesSetup = isOrgAdmin && canSeeSetup(permissions);
  const orgRoute = (href?: string) => (href && slug ? rewriteNavRoute(slug, href) : href);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [setup, setSetup] = useState<OrgSetupProgress | null>(null);
  const [setupLoaded, setSetupLoaded] = useState(!seesSetup);
  const [accessReviewBusy, setAccessReviewBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const body = await api<{ success: true; data: AdminOverview }>("/api/org/dashboard/overview");
      setData(body.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Unable to load dashboard data.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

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

  if (setupPending) {
    return <LoadingMark label="Loading admin overview…" fullPage showText />;
  }

  return (
    <>
      <header className="app-hero overview-hero">
        <div className="overview-hero-copy">
          <p className="eyebrow">Admin Overview</p>
          <h1>
            {greetingFor()},{" "}
            {shortDisplayName(data?.greetingName, readUser()?.memberships?.[0]?.organization.name)}
          </h1>
          <p className="lede">
            {setupInProgress
              ? "Finish organization setup, then use this dashboard for people, activity, and pending work."
              : "A quick snapshot of people, recent activity, pending work, and integration health for this organization."}
          </p>
        </div>
        <button
          type="button"
          className={`overview-refresh${loading ? " is-busy" : ""}`}
          aria-label="Refresh"
          title="Refresh"
          onClick={() => {
            void load();
            void loadSetup();
          }}
          disabled={loading}
        >
          <RefreshCw size={18} strokeWidth={2.25} aria-hidden />
        </button>
      </header>

      {setup && setupInProgress ? (
        <>
          <p className="overview-setup-note">
            Work through these steps in order. Step 1 uses the company details you entered at
            signup; then add departments, review access, and invite your first employee.
          </p>
          <OrgSetupChecklist
            orgSlug={slug}
            progress={setup}
            onMarkAccessReviewed={
              permissions.includes("roles.manage") ? () => void markAccessReviewed() : undefined
            }
            accessReviewBusy={accessReviewBusy}
          />
        </>
      ) : null}

      {isOrgAdmin ? (
        <section className="overview-myspace card" aria-label="My Space shortcut">
          <div className="overview-myspace-copy">
            <p className="eyebrow">Personal</p>
            <h2>My Space</h2>
            <p className="hint">
              Your profile, personal shortcuts, and the employee view — separate from admin tasks on
              this page.
            </p>
            {workspace.personalProfileComplete === false &&
            workspace.missingProfileFields?.length ? (
              <p className="overview-myspace-profile">
                Profile fields still needed:{" "}
                <span className="setup-missing-analytics">
                  {workspace.missingProfileFields.join(" · ")}
                </span>
                .{" "}
                <Link className="text-btn" to={orgPath(slug, "profile")}>
                  Complete on Profile
                </Link>
              </p>
            ) : null}
          </div>
          <div className="overview-myspace-actions">
            <Link className="overview-myspace-cta" to={orgPath(slug, "")}>
              <Button type="button">Go to My Space</Button>
            </Link>
            <Link className="text-btn overview-myspace-profile-link" to={orgPath(slug, "profile")}>
              Open profile
            </Link>
          </div>
        </section>
      ) : null}

      <section className="overview-grid" aria-busy={loading}>
        <OverviewCard
          title="Total Users"
          loading={loading}
          available={cards?.totalUsers.available !== false}
          href={cards?.totalUsers.available ? orgRoute(cards.totalUsers.href) : undefined}
          actionLabel="View people"
          attention={false}
        >
          {cards?.totalUsers.available ? (
            cards.totalUsers.total === 0 ? (
              <p className="hint">No users added yet.</p>
            ) : (
              <>
                <p className="overview-metric">{cards.totalUsers.total.toLocaleString()}</p>
                <p className="overview-support">
                  {cards.totalUsers.active.toLocaleString()} active ·{" "}
                  {cards.totalUsers.inactive.toLocaleString()} on leave
                  {cards.totalUsers.deactivated
                    ? ` · ${cards.totalUsers.deactivated.toLocaleString()} deactivated`
                    : ""}
                </p>
                {cards.totalUsers.addedThisMonth > 0 ? (
                  <p className="overview-support">
                    +{cards.totalUsers.addedThisMonth} added this month
                  </p>
                ) : null}
              </>
            )
          ) : (
            <p className="hint">You do not have access to people counts.</p>
          )}
        </OverviewCard>

        <OverviewCard
          title="Activity Logs"
          loading={loading}
          available={cards?.activityLogs.available !== false}
          href={cards?.activityLogs.available ? orgRoute(cards.activityLogs.href) : undefined}
          actionLabel="View all"
          attention={false}
        >
          {cards?.activityLogs.available ? (
            cards.activityLogs.todayCount === 0 && !cards.activityLogs.latest ? (
              <p className="hint">No recent activity.</p>
            ) : (
              <>
                <p className="overview-metric">
                  {cards.activityLogs.todayCount.toLocaleString()}
                  <span className="overview-metric-suffix"> today</span>
                </p>
                {cards.activityLogs.latest ? (
                  <p className="overview-support">
                    Last: {cards.activityLogs.latest.summary}
                    <br />
                    {relativeTime(cards.activityLogs.latest.timestamp)}
                  </p>
                ) : (
                  <p className="hint">No recent activity.</p>
                )}
              </>
            )
          ) : (
            <p className="hint">You do not have access to activity logs.</p>
          )}
        </OverviewCard>

        <OverviewCard
          title="System Updates"
          loading={loading}
          available
          href={orgRoute(cards?.systemUpdates.href)}
          actionLabel="View all"
          attention={false}
        >
          {cards?.systemUpdates.latest ? (
            <>
              <p className="overview-metric-title">{cards.systemUpdates.latest.title}</p>
              <p className="overview-support">
                {relativeTime(cards.systemUpdates.latest.publishedAt)}
              </p>
            </>
          ) : (
            <p className="hint">No new system updates.</p>
          )}
        </OverviewCard>

        <OverviewCard
          title="Pending Actions"
          loading={loading}
          available
          href={orgRoute(cards?.pendingActions.href)}
          actionLabel={
            cards?.pendingActions.setupComplete === false ? "Continue setup" : "View actions"
          }
          attention={(cards?.pendingActions.count ?? 0) > 0}
        >
          {(cards?.pendingActions.count ?? 0) === 0 ? (
            <p className="hint">Setup is complete. You&apos;re all caught up.</p>
          ) : (
            <>
              <p className="overview-metric">{cards?.pendingActions.count}</p>
              <p className="overview-support">Setup or configuration steps still open</p>
              {cards?.pendingActions.breakdown?.length ? (
                <ul className="overview-breakdown">
                  {cards.pendingActions.breakdown.map((row) => (
                    <li key={row.label}>
                      {row.href ? (
                        <Link to={orgRoute(row.href) || "#"}>{row.label}</Link>
                      ) : (
                        <span>{row.label}</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          )}
        </OverviewCard>

        <OverviewCard
          title="Pending Access Requests"
          loading={loading}
          available={cards?.pendingAccessRequests.available !== false}
          href={
            cards?.pendingAccessRequests.available
              ? orgRoute(cards.pendingAccessRequests.href)
              : undefined
          }
          actionLabel="Review requests"
          attention={
            Boolean(cards?.pendingAccessRequests.available) &&
            (cards?.pendingAccessRequests.available ? cards.pendingAccessRequests.count > 0 : false)
          }
        >
          {cards?.pendingAccessRequests.available ? (
            (cards.pendingAccessRequests.count ?? 0) === 0 ? (
              <p className="hint">No pending access requests.</p>
            ) : (
              <>
                <p className="overview-metric">{cards.pendingAccessRequests.count}</p>
                <p className="overview-support">Requests pending review</p>
              </>
            )
          ) : (
            <p className="hint">You do not have access to access requests.</p>
          )}
        </OverviewCard>

        <OverviewCard
          title="Integration Status"
          loading={loading}
          available={cards?.integrations.available !== false}
          href={cards?.integrations.available ? orgRoute(cards.integrations.href) : undefined}
          actionLabel="View integrations"
          attention={
            Boolean(cards?.integrations.available) &&
            (cards?.integrations.available ? cards.integrations.actionRequired > 0 : false)
          }
        >
          {cards?.integrations.available ? (
            cards.integrations.connected +
              cards.integrations.actionRequired +
              cards.integrations.disconnected ===
            0 ? (
              <p className="hint">No integrations configured.</p>
            ) : (
              <>
                <p className="overview-support">
                  {cards.integrations.connected} connected
                  {cards.integrations.actionRequired
                    ? ` · ${cards.integrations.actionRequired} action required`
                    : ""}
                  {cards.integrations.disconnected
                    ? ` · ${cards.integrations.disconnected} disconnected`
                    : ""}
                </p>
                <ul className="overview-breakdown">
                  {cards.integrations.items.map((item) => (
                    <li key={item.id}>
                      <span>{item.name}</span>
                      <strong className={`overview-status is-${item.status.toLowerCase()}`}>
                        {item.status.replaceAll("_", " ")}
                      </strong>
                    </li>
                  ))}
                </ul>
              </>
            )
          ) : (
            <p className="hint">You do not have access to integration status.</p>
          )}
        </OverviewCard>
      </section>
    </>
  );
}

function OverviewCard({
  title,
  loading,
  available,
  href,
  actionLabel,
  attention,
  children,
}: {
  title: string;
  loading: boolean;
  available: boolean;
  href?: string;
  actionLabel: string;
  attention: boolean;
  children: ReactNode;
}) {
  const body = (
    <>
      <div className="overview-card-head">
        <h2>{title}</h2>
        {attention ? <span className="status-pill is-attention">Action required</span> : null}
      </div>
      <div className="overview-card-body">
        {loading ? (
          <div className="overview-skeleton" aria-hidden>
            <span />
            <span />
          </div>
        ) : (
          children
        )}
      </div>
      {!loading && available && href ? (
        <p className="overview-card-action">
          {actionLabel} <span aria-hidden>→</span>
        </p>
      ) : null}
    </>
  );

  if (!loading && available && href) {
    return (
      <Link className={`card overview-card${attention ? " is-attention" : ""}`} to={href}>
        {body}
      </Link>
    );
  }

  return <article className="card overview-card is-static">{body}</article>;
}
