import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import AdminPageHeader from "./AdminPageHeader";
import { usePlatform } from "./PlatformContext";
import { IconWarning } from "./icons";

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
};

const RANGE_LABELS: Record<OverviewRange, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  year: "This year",
};

const CHART = { w: 720, h: 240, top: 14, right: 18, bottom: 10, left: 6 };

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

const svgXFromClient = (svg: SVGSVGElement, clientX: number) => {
  const matrix = svg.getScreenCTM();
  if (!matrix) {
    return null;
  }
  const point = svg.createSVGPoint();
  point.x = clientX;
  point.y = 0;
  return point.matrixTransform(matrix.inverse()).x;
};

const clientXFromSvgX = (svg: SVGSVGElement, svgX: number) => {
  const matrix = svg.getScreenCTM();
  if (!matrix) {
    return null;
  }
  const point = svg.createSVGPoint();
  point.x = svgX;
  point.y = 0;
  return point.matrixTransform(matrix).x;
};

export default function PlatformOverviewPage() {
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

  const warningAlerts = overview?.alerts.filter((alert) => alert.severity === "warning") ?? [];

  return (
    <div className="overview-page">
      <AdminPageHeader title="Overview" />

      <div className="admin-page-body overview-dash">
        {warningAlerts.map((alert) => (
          <AlertBanner key={alert.id} alert={alert} />
        ))}

        <section className="overview-metrics" aria-busy={loading}>
          <article className="admin-card overview-metric-card">
            <p className="overview-metric-label">Entities</p>
            <p className="overview-metric-value">
              {overview ? overview.stats.totalEntities : orgs.length}
            </p>
          </article>
          <article className="admin-card overview-metric-card">
            <p className="overview-metric-label">Pending invites</p>
            <p className="overview-metric-value">
              {overview ? overview.stats.pendingInvites : "—"}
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
  const [hover, setHover] = useState<{ index: number; tooltipLeftPx: number } | null>(null);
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
  const axisLabelStyle = (index: number): CSSProperties => {
    if (trend.length <= 1) {
      return { left: "50%" };
    }
    const leftPct = (xAt(index) / CHART.w) * 100;
    if (index === 0) {
      return { left: `${leftPct}%`, transform: "none" };
    }
    if (index === trend.length - 1) {
      return { left: `${leftPct}%`, transform: "translateX(-100%)" };
    }
    return { left: `${leftPct}%` };
  };
  const hoverIndex = hover?.index ?? null;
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
        <div className="overview-chart-svg-wrap">
          <svg
            viewBox={`0 0 ${CHART.w} ${CHART.h}`}
            preserveAspectRatio="xMinYMid meet"
            role="img"
            aria-label="Employee and invitation volume over time"
            className="overview-chart-svg"
            onMouseLeave={() => setHover(null)}
            onMouseMove={(event) => {
              const svg = event.currentTarget;
              const svgX = svgXFromClient(svg, event.clientX);
              if (svgX === null) {
                return;
              }
              const ratio = Math.min(Math.max((svgX - CHART.left) / plotW, 0), 1);
              const index = Math.min(
                Math.max(Math.round(ratio * Math.max(trend.length - 1, 0)), 0),
                trend.length - 1,
              );
              const wrap = svg.parentElement;
              const markerScreenX = clientXFromSvgX(svg, xAt(index));
              if (!wrap || markerScreenX === null) {
                return;
              }
              setHover({
                index,
                tooltipLeftPx: markerScreenX - wrap.getBoundingClientRect().left,
              });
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
              <circle
                cx={lastInvite.x}
                cy={lastInvite.y}
                r="3.5"
                fill="var(--overview-line-muted)"
              />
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
          {hover && hovered ? (
            <p
              className="overview-chart-tooltip"
              role="status"
              style={{ left: `${hover.tooltipLeftPx}px` }}
            >
              <strong>{hovered.label}</strong>
              <span>
                {hovered.employees.toLocaleString()} employees ·{" "}
                {hovered.invitations.toLocaleString()} invitations
              </span>
            </p>
          ) : null}
        </div>
        <div className="overview-chart-x">
          {trend
            .map((point, index) => ({ point, index }))
            .filter(
              ({ index }) =>
                index === 0 || index === trend.length - 1 || index % labelStep === 0,
            )
            .map(({ point, index }) => (
              <span key={point.date} style={axisLabelStyle(index)}>
                {point.label}
              </span>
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
