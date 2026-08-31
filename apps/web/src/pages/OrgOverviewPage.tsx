import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { shortDisplayName } from "../lib/display-name";
import { rewriteNavRoute } from "../lib/org-routes";
import type { AdminOverview } from "../lib/types";
import Button from "../ui/Button";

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

type Props = {
  onError: (message: string) => void;
};

export default function OrgOverviewPage({ onError }: Props) {
  const slug = orgSlugFromUser(readUser());
  const orgRoute = (href?: string) => (href && slug ? rewriteNavRoute(slug, href) : href);
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const body = await api<{ success: true; data: AdminOverview }>("/api/org/dashboard/overview");
      setData(body.data);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unable to load dashboard data.";
      setLoadError(message);
      onError(message);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const cards = data?.cards;

  return (
    <>
      <header className="app-hero">
        <p className="eyebrow">Admin Overview</p>
        <h1>
          {greetingFor()},{" "}
          {shortDisplayName(
            data?.greetingName,
            readUser()?.memberships?.[0]?.organization.name,
          )}
        </h1>
        <p className="lede">
          A quick snapshot of people, recent activity, pending work, and integration health for this
          organization.
        </p>
        <div className="row-actions">
          <Button type="button" variant="ghost" onClick={() => void load()} disabled={loading}>
            Refresh
          </Button>
        </div>
      </header>

      {loadError ? (
        <section className="card overview-global-error">
          <p className="error">{loadError}</p>
          <Button type="button" onClick={() => void load()}>
            Retry
          </Button>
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
                  {cards.totalUsers.inactive.toLocaleString()} inactive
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
          actionLabel="View actions"
          attention={(cards?.pendingActions.count ?? 0) > 0}
        >
          {(cards?.pendingActions.count ?? 0) === 0 ? (
            <p className="hint">You&apos;re all caught up.</p>
          ) : (
            <>
              <p className="overview-metric">{cards?.pendingActions.count}</p>
              <p className="overview-support">Actions require your attention</p>
              {cards?.pendingActions.breakdown?.length ? (
                <ul className="overview-breakdown">
                  {cards.pendingActions.breakdown.map((row) => (
                    <li key={row.label}>
                      <span>{row.label}</span>
                      <strong>{row.count}</strong>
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
