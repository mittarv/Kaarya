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

type EntityTrendPoint = {
  date: string;
  label: string;
  employees: number;
};

type EntityTrendSeries = {
  id: string;
  name: string;
  points: EntityTrendPoint[];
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
    entityTrends: EntityTrendSeries[];
    entities: EntityActivity[];
  };
};

const RANGE_LABELS: Record<OverviewRange, string> = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  year: "This year",
};

const CHART = { w: 720, h: 240, top: 14, right: 18, bottom: 10, left: 6 };

const ENTITY_LINE_COLORS = [
  "var(--admin-primary, #287067)",
  "#3d8b80",
  "#5aa896",
  "#6b7280",
  "#8b5a6b",
  "#4f6d9a",
  "#9a7b4f",
  "#7c5cbf",
];

const niceCeiling = (value: number) => {
  if (value <= 0) return 4;
  const exp = 10 ** Math.floor(Math.log10(value));
  const n = value / exp;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * exp;
};

const yAxisTicks = (maxValue: number) => {
  const top = Math.max(niceCeiling(maxValue), 1);
  const divisions = 4;
  const ticks: number[] = [];
  for (let i = 0; i <= divisions; i += 1) {
    const value = Math.round((top * (divisions - i)) / divisions);
    if (ticks.at(-1) !== value) {
      ticks.push(value);
    }
  }
  return ticks;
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
              <p>Employee headcount over time, one line per entity</p>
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
            series={overview?.activity.entityTrends ?? []}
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
  series,
  entities,
  loading,
}: {
  series: EntityTrendSeries[];
  entities: EntityActivity[];
  loading: boolean;
}) {
  const [hover, setHover] = useState<{ index: number; tooltipLeftPx: number } | null>(null);

  const timeline = series[0]?.points ?? [];
  const maxValue = useMemo(
    () =>
      niceCeiling(
        Math.max(0, ...series.flatMap((row) => row.points.map((point) => point.employees))),
      ),
    [series],
  );
  const ticks = useMemo(() => yAxisTicks(maxValue), [maxValue]);
  const axisTop = ticks[0] ?? maxValue;
  const plotW = CHART.w - CHART.left - CHART.right;
  const plotH = CHART.h - CHART.top - CHART.bottom;
  const xAt = (index: number) =>
    CHART.left +
    (timeline.length <= 1 ? plotW / 2 : (index / Math.max(timeline.length - 1, 1)) * plotW);
  const yAt = (value: number) => CHART.top + (1 - value / Math.max(axisTop, 1)) * plotH;

  const lineSeries = useMemo(
    () =>
      series.map((row, seriesIndex) => ({
        id: row.id,
        name: row.name,
        color: ENTITY_LINE_COLORS[seriesIndex % ENTITY_LINE_COLORS.length],
        points: row.points.map((point, index) => ({
          x: xAt(index),
          y: yAt(point.employees),
          employees: point.employees,
          label: point.label,
          date: point.date,
        })),
      })),
    [series, axisTop, timeline.length],
  );

  const labelStep = Math.max(1, Math.ceil((timeline.length - 1) / 4));
  const axisLabelStyle = (index: number): CSSProperties => {
    if (timeline.length <= 1) {
      return { left: "50%" };
    }
    const leftPct = (xAt(index) / CHART.w) * 100;
    if (index === 0) {
      return { left: `${leftPct}%`, transform: "none" };
    }
    if (index === timeline.length - 1) {
      return { left: `${leftPct}%`, transform: "translateX(-100%)" };
    }
    return { left: `${leftPct}%` };
  };

  const hoverIndex = hover?.index ?? null;
  const hoveredDate = hoverIndex === null ? null : timeline[hoverIndex]?.date;

  if (loading) {
    return <p className="admin-loading">Loading activity…</p>;
  }

  if (timeline.length === 0 || series.length === 0) {
    return (
      <div className="overview-chart-empty">
        <p>No entities yet. Onboard an entity to see employee headcount over time.</p>
      </div>
    );
  }

  return (
    <div className="overview-chart">
      <div className="overview-chart-plot">
        <div className="overview-chart-y" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick}>{tick.toLocaleString()}</span>
          ))}
        </div>
        <div className="overview-chart-svg-wrap">
          <svg
            viewBox={`0 0 ${CHART.w} ${CHART.h}`}
            preserveAspectRatio="xMinYMid meet"
            role="img"
            aria-label="Employee headcount by entity over time"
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
                Math.max(Math.round(ratio * Math.max(timeline.length - 1, 0)), 0),
                timeline.length - 1,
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
            {ticks.map((tick) => (
              <line
                key={`grid-${tick}`}
                className="overview-chart-grid"
                x1={CHART.left}
                x2={CHART.w - CHART.right}
                y1={yAt(tick)}
                y2={yAt(tick)}
              />
            ))}
            {lineSeries.map((row) => (
              <path
                key={row.id}
                d={linePath(row.points)}
                fill="none"
                stroke={row.color}
                strokeWidth="2.25"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
            {hoverIndex !== null ? (
              <line
                x1={xAt(hoverIndex)}
                x2={xAt(hoverIndex)}
                y1={CHART.top}
                y2={CHART.h - CHART.bottom}
                stroke="var(--admin-border)"
                strokeDasharray="4 4"
              />
            ) : null}
            {hoverIndex !== null
              ? lineSeries.map((row) => {
                  const point = row.points[hoverIndex];
                  if (!point) {
                    return null;
                  }
                  return (
                    <circle
                      key={`${row.id}-hover`}
                      cx={point.x}
                      cy={point.y}
                      r="4"
                      fill={row.color}
                    />
                  );
                })
              : null}
          </svg>
          {hover && hoveredDate ? (
            <p
              className="overview-chart-tooltip"
              role="status"
              style={{ left: `${hover.tooltipLeftPx}px` }}
            >
              <strong>{timeline[hover.index]?.label}</strong>
              <span>
                {lineSeries
                  .map((row) => {
                    const count = row.points[hover.index]?.employees ?? 0;
                    return `${row.name}: ${count.toLocaleString()}`;
                  })
                  .join(" · ")}
              </span>
            </p>
          ) : null}
        </div>
        <div className="overview-chart-x">
          {timeline
            .map((point, index) => ({ point, index }))
            .filter(
              ({ index }) =>
                index === 0 || index === timeline.length - 1 || index % labelStep === 0,
            )
            .map(({ point, index }) => (
              <span key={point.date} style={axisLabelStyle(index)}>
                {point.label}
              </span>
            ))}
        </div>
      </div>
      <div className="overview-chart-legend">
        {lineSeries.map((row) => (
          <span key={row.id}>
            <i style={{ background: row.color }} /> {row.name}
          </span>
        ))}
      </div>
      {entities.length ? (
        <ul className="overview-entity-breakdown">
          {entities.map((entity) => (
            <li key={entity.id}>
              <strong>{entity.name}</strong>
              <span>
                {entity.employees.toLocaleString()}{" "}
                {entity.employees === 1 ? "employee" : "employees"} now
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
