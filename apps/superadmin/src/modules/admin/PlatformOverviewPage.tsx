import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import AdminPageHeader from "./AdminPageHeader";
import { usePlatform } from "./PlatformContext";
import { IconWarning } from "./icons";
import { initials } from "./utils";

type OverviewRange = "7d" | "30d" | "year";

type OverviewAlert = {
  id: string;
  severity: "warning" | "info";
  title: string;
  message: string;
  href: string;
  hrefLabel: string;
};

type TrendPoint = {
  date: string;
  label: string;
  employees: number;
  invitations: number;
};

type EntityActivity = {
  id: string;
  name: string;
  employees: number;
  invitations: number;
};

type ActivityItem = {
  id: string;
  kind: "join" | "invite" | "entity" | "email";
  name: string | null;
  message: string;
  at: string;
};

type PlatformOverview = {
  greetingName: string;
  smtpConfigured: boolean;
  alerts: OverviewAlert[];
  stats: {
    totalEntities: number;
    pendingInvites: number;
    invitesNeedingAttention: number;
  };
  activity: {
    range: OverviewRange;
    trend: TrendPoint[];
    entities: EntityActivity[];
  };
  recentActivity: ActivityItem[];
};

const RANGE_LABELS: Record<OverviewRange, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  year: "This year",
};

const CHART = { w: 720, h: 240, top: 14, right: 18, bottom: 10, left: 6 };

const startOfLocalDay = (value: Date) =>
  new Date(value.getFullYear(), value.getMonth(), value.getDate());

const formatActivityAt = (iso: string) => {
  const date = new Date(iso);
  const now = new Date();
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const dayDiff = Math.round(
    (startOfLocalDay(now).getTime() - startOfLocalDay(date).getTime()) / 86_400_000,
  );
  if (dayDiff === 0) return `Today, ${time}`;
  if (dayDiff === 1) return `Yesterday, ${time}`;
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
};

const relativeUpdated = (iso: string | null) => {
  if (!iso) return "Last updated just now";
  const delta = Date.now() - new Date(iso).getTime();
  if (delta < 60_000) return "Last updated just now";
  if (delta < 3_600_000) return `Last updated ${Math.max(1, Math.round(delta / 60_000))} min ago`;
  if (delta < 86_400_000)
    return `Last updated ${Math.max(1, Math.round(delta / 3_600_000))} hr ago`;
  return `Last updated ${formatActivityAt(iso)}`;
};

const niceCeiling = (value: number) => {
  if (value <= 0) return 4;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * exp;
};

const linePath = (points: Array<{ x: number; y: number }>) =>
  points
    .map((point, index) => `${index === 0 ? "M" : "L"}${point.x.toFixed(2)} ${point.y.toFixed(2)}`)
    .join(" ");

export default function PlatformOverviewPage() {
  const user = readUser();
  const { orgs, setError } = usePlatform();
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<OverviewRange>("30d");

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const body = await api<{ success: true; data: PlatformOverview }>(
        `/api/platform/overview?range=${range}`,
      );
      setOverview(body.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load overview.");
    } finally {
      setLoading(false);
    }
  }, [range, setError]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const displayName = user
    ? `${user.firstName} ${user.lastName}`.trim() || user.email
    : overview?.greetingName || "Admin";
  const activeEntities = orgs.filter((org) => org.status === "ACTIVE").length;
  const pendingEntities = orgs.filter((org) => (org.invites?.length ?? 0) > 0).length;
  const warningAlerts = overview?.alerts.filter((alert) => alert.severity === "warning") ?? [];
  const latestAt = overview?.recentActivity[0]?.at ?? null;

  return (
    <div className="overview-page">
      <AdminPageHeader
        title="Overview"
        crumbs={[{ label: "Overview" }]}
        actions={<p className="overview-updated">{relativeUpdated(latestAt)}</p>}
      />

      <div className="admin-page-body overview-dash">
        {warningAlerts.map((alert) => (
          <AlertBanner key={alert.id} alert={alert} />
        ))}

        <article className="admin-card overview-panel">
          <h2>Organization details</h2>
          <div className="overview-admin">
            <span className="overview-admin-avatar" aria-hidden="true">
              {initials(displayName)}
            </span>
            <div>
              <p className="overview-admin-name">{displayName}</p>
              <p>Organization administrator</p>
              <p>{user?.email}</p>
            </div>
          </div>
        </article>

        <section className="overview-metrics" aria-busy={loading}>
          <article className="admin-card overview-metric-card">
            <p className="overview-metric-label">Entities</p>
            <p className="overview-metric-value">
              {overview ? overview.stats.totalEntities : orgs.length}
            </p>
            <p className="overview-metric-support">
              {activeEntities} active · {pendingEntities} pending
            </p>
          </article>
          <article className="admin-card overview-metric-card">
            <p className="overview-metric-label">Pending invites</p>
            <p className="overview-metric-value">
              {overview ? overview.stats.pendingInvites : "—"}
            </p>
            <p className="overview-metric-support">
              {overview && overview.stats.invitesNeedingAttention > 0
                ? `${overview.stats.invitesNeedingAttention} need attention`
                : "Needs follow-up"}
            </p>
          </article>
        </section>

        <article className="admin-card overview-panel">
          <div className="overview-panel-head">
            <div>
              <h2>Organization activity</h2>
              <p>Employee and invitation volume across entities</p>
            </div>
            <label className="overview-range">
              <span className="sr-only">Time range</span>
              <select
                value={range}
                onChange={(event) => setRange(event.target.value as OverviewRange)}
              >
                {(Object.keys(RANGE_LABELS) as OverviewRange[]).map((id) => (
                  <option key={id} value={id}>
                    {RANGE_LABELS[id]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ActivityChart
            trend={overview?.activity.trend ?? []}
            entities={overview?.activity.entities ?? []}
            loading={loading && !overview}
          />
        </article>

        <article className="admin-card overview-panel">
          <h2>Recent activity</h2>
          {loading && !overview ? (
            <p className="admin-loading">Loading activity…</p>
          ) : overview && overview.recentActivity.length === 0 ? (
            <p className="admin-help">No recent entity, employee, or invitation activity.</p>
          ) : (
            <ul className="overview-activity is-plain">
              {(overview?.recentActivity ?? []).map((item) => (
                <li key={item.id}>
                  <p>{item.message}</p>
                  <time dateTime={item.at}>{formatActivityAt(item.at)}</time>
                </li>
              ))}
            </ul>
          )}
        </article>
      </div>
    </div>
  );
}

function AlertBanner({ alert }: { alert: OverviewAlert }) {
  return (
    <section className={`overview-alert is-${alert.severity}`} role="status">
      <div className="overview-alert-copy">
        <IconWarning width={18} height={18} />
        <div>
          <h2>{alert.title}</h2>
          <p>{alert.message}</p>
        </div>
      </div>
      <Link className="admin-btn-primary overview-alert-action" to={alert.href}>
        {alert.hrefLabel}
      </Link>
    </section>
  );
}

function ActivityChart({
  trend,
  entities,
  loading,
}: {
  trend: TrendPoint[];
  entities: EntityActivity[];
  loading: boolean;
}) {
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const maxValue = useMemo(
    () =>
      niceCeiling(Math.max(0, ...trend.flatMap((point) => [point.employees, point.invitations]))),
    [trend],
  );
  const ticks = [1, 0.75, 0.5, 0.25, 0].map((part) => Math.round(maxValue * part));
  const plotW = CHART.w - CHART.left - CHART.right;
  const plotH = CHART.h - CHART.top - CHART.bottom;
  const xAt = (index: number) =>
    CHART.left + (trend.length <= 1 ? plotW / 2 : (index / (trend.length - 1)) * plotW);
  const yAt = (value: number) => CHART.top + (1 - value / Math.max(maxValue, 1)) * plotH;
  const employeePoints = trend.map((point, index) => ({
    x: xAt(index),
    y: yAt(point.employees),
  }));
  const invitePoints = trend.map((point, index) => ({
    x: xAt(index),
    y: yAt(point.invitations),
  }));
  const labelStep = Math.max(1, Math.ceil((trend.length - 1) / 4));
  const hovered = hoverIndex === null ? null : (trend[hoverIndex] ?? null);

  if (loading) {
    return <p className="admin-loading">Loading activity…</p>;
  }

  if (trend.length === 0) {
    return (
      <div className="overview-chart-empty">
        <p>No entities yet. Onboard an entity to see employee and invitation volume here.</p>
      </div>
    );
  }

  const lastEmployee = employeePoints.at(-1);
  const lastInvite = invitePoints.at(-1);
  const areaPath =
    employeePoints.length > 0
      ? `${linePath(employeePoints)} L${xAt(trend.length - 1).toFixed(2)} ${yAt(0).toFixed(2)} L${xAt(0).toFixed(2)} ${yAt(0).toFixed(2)} Z`
      : "";

  return (
    <div className="overview-chart">
      <div className="overview-chart-plot">
        <div className="overview-chart-y" aria-hidden="true">
          {ticks.map((tick, index) => (
            <span key={`${tick}-${index}`}>{tick.toLocaleString()}</span>
          ))}
        </div>
        <svg
          viewBox={`0 0 ${CHART.w} ${CHART.h}`}
          role="img"
          aria-label="Employee and invitation volume over time"
          onMouseLeave={() => setHoverIndex(null)}
          onMouseMove={(event) => {
            const bounds = event.currentTarget.getBoundingClientRect();
            const ratio = (event.clientX - bounds.left) / Math.max(bounds.width, 1);
            const index = Math.round(ratio * Math.max(trend.length - 1, 0));
            setHoverIndex(Math.min(Math.max(index, 0), trend.length - 1));
          }}
        >
          <defs>
            <linearGradient id="overview-emp-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--overview-line)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--overview-line)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {ticks.map((tick, index) => (
            <line
              key={`grid-${tick}-${index}`}
              className="overview-chart-grid"
              x1={CHART.left}
              x2={CHART.w - CHART.right}
              y1={yAt(tick)}
              y2={yAt(tick)}
            />
          ))}
          {areaPath ? <path d={areaPath} fill="url(#overview-emp-fill)" /> : null}
          <path
            d={linePath(invitePoints)}
            fill="none"
            stroke="var(--overview-line-muted)"
            strokeWidth="2.25"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d={linePath(employeePoints)}
            fill="none"
            stroke="var(--overview-line)"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {hovered && hoverIndex !== null ? (
            <line
              x1={xAt(hoverIndex)}
              x2={xAt(hoverIndex)}
              y1={CHART.top}
              y2={CHART.h - CHART.bottom}
              stroke="var(--admin-border)"
              strokeDasharray="4 4"
            />
          ) : null}
          {lastEmployee ? (
            <circle cx={lastEmployee.x} cy={lastEmployee.y} r="4" fill="var(--overview-line)" />
          ) : null}
          {lastInvite ? (
            <circle cx={lastInvite.x} cy={lastInvite.y} r="3.5" fill="var(--overview-line-muted)" />
          ) : null}
          {hovered && hoverIndex !== null ? (
            <>
              <circle
                cx={xAt(hoverIndex)}
                cy={yAt(hovered.employees)}
                r="4.5"
                fill="var(--overview-line)"
              />
              <circle
                cx={xAt(hoverIndex)}
                cy={yAt(hovered.invitations)}
                r="4"
                fill="#fff"
                stroke="var(--overview-line-muted)"
                strokeWidth="2"
              />
            </>
          ) : null}
        </svg>
        {hovered ? (
          <p className="overview-chart-tooltip" role="status">
            {hovered.label}: {hovered.employees.toLocaleString()} employees ·{" "}
            {hovered.invitations.toLocaleString()} invitations
          </p>
        ) : null}
        <div className="overview-chart-x">
          {trend
            .filter(
              (_, index) => index === 0 || index === trend.length - 1 || index % labelStep === 0,
            )
            .map((point) => (
              <span key={point.date}>{point.label}</span>
            ))}
        </div>
      </div>
      <div className="overview-chart-legend">
        <span>
          <i className="is-employees" /> Employees
        </span>
        <span>
          <i /> Invitations
        </span>
      </div>
      {entities.length ? (
        <ul className="overview-entity-breakdown">
          {entities.map((entity) => (
            <li key={entity.id}>
              <strong>{entity.name}</strong>
              <span>
                {entity.employees.toLocaleString()}{" "}
                {entity.employees === 1 ? "employee" : "employees"}
                {entity.invitations
                  ? ` · ${entity.invitations.toLocaleString()} ${entity.invitations === 1 ? "invite" : "invites"}`
                  : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
