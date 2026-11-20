import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import { isPlaceholderOrganizationName } from "../../lib/organization-name";
import {
  IconBuilding,
  IconChevronDown,
  IconChevronRight,
  IconCircle,
  IconSearch,
  IconUsers,
} from "./icons";
import { usePlatform } from "./PlatformContext";
import { buildEntitiesList } from "../../lib/overview-entity-analytics";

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

const RANGE_OPTIONS: Array<{ id: OverviewRange; label: string }> = [
  { id: "30d", label: "Past 30 days" },
  { id: "7d", label: "Past 7 days" },
  { id: "year", label: "Year to date" },
];

export default function PlatformOverviewPage() {
  const { orgs, smtp, google, instanceGoogleConfigured, setError } = usePlatform();
  const navigate = useNavigate();
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<OverviewRange>("30d");
  const [policyPublished, setPolicyPublished] = useState(false);
  const [_adminCount, setAdminCount] = useState(1);
  const [chartEntity, setChartEntity] = useState("all");
  const [entitySearch, setEntitySearch] = useState("");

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

  useEffect(() => {
    void api<{
      success: true;
      data: Array<{ status: string; currentVersion: { status: string } | null }>;
    }>("/api/platform/handbook-policies")
      .then((body) => {
        setPolicyPublished(
          body.data.some(
            (row) =>
              row.status === "published" ||
              row.currentVersion?.status === "published" ||
              Boolean(row.currentVersion),
          ),
        );
      })
      .catch(() => setPolicyPublished(false));

    void api<{ success: true; data: Array<{ isOwner?: boolean }> }>("/api/platform/staff")
      .then((body) => setAdminCount(body.data.length))
      .catch(() => setAdminCount(1));
  }, []);

  const user = readUser();
  const activeEntities = orgs.filter((org) => org.status === "ACTIVE").length;
  const settingUpEntities = orgs.filter((org) => org.status !== "ACTIVE").length;
  const totalEntities = orgs.length;
  const employees = overview?.activity.entities.reduce((sum, row) => sum + row.employees, 0) ?? 0;
  const pendingInvites = overview?.stats.pendingInvites ?? 0;

  const calendarsAttached =
    orgs.length > 0 && orgs.every((org) => (org.holidayCalendars?.length ?? 0) > 0);

  // Setup Progress steps exactly as in Figma
  const steps: Array<{
    id: string;
    label: string;
    done: boolean;
    href: string;
    actionLabel: string;
  }> = [
    {
      id: "entities",
      label: "Entities added",
      done: orgs.length > 0,
      href: "/platform/organizations?add=1",
      actionLabel: "Add entity",
    },
    {
      id: "brand",
      label: "Brand & appearance",
      done: Boolean(
        user?.organizationName && !isPlaceholderOrganizationName(user.organizationName),
      ),
      href: "/platform/branding",
      actionLabel: "Configure",
    },
    {
      id: "structure",
      label: "Organization structure",
      done: true,
      href: "/platform/departments",
      actionLabel: "Configure",
    },
    {
      id: "google",
      label: "Google Sign-in connected",
      done: Boolean(instanceGoogleConfigured || google.secretSet || google.relayConfigured),
      href: "/platform/authentication",
      actionLabel: "Connect",
    },
    {
      id: "calendars",
      label: "Assign holiday calendars",
      done: calendarsAttached,
      href: "/platform/calendars",
      actionLabel: "Configure",
    },
    {
      id: "email",
      label: "Verify email domain",
      done: Boolean(overview?.smtpConfigured || smtp.passwordSet),
      href: "/platform/email",
      actionLabel: "Verify",
    },
    {
      id: "policies",
      label: "Publish all policies",
      done: policyPublished,
      href: policyPublished ? "/platform/policies" : "/platform/policies?create=1",
      actionLabel: "Review",
    },
  ];

  const doneCount = steps.filter((step) => step.done).length;
  const progressPercent = Math.round((doneCount / steps.length) * 100);

  // Needs Attention items
  const attentionItems = useMemo(() => {
    const list: Array<{
      id: string;
      title: string;
      description: string;
      buttonLabel: string;
      href: string;
    }> = [];

    // 1. Holiday calendar - only if an entity actually lacks one
    const orgMissingCalendar = orgs.find(
      (o) => !o.holidayCalendars || o.holidayCalendars.length === 0,
    );
    if (orgMissingCalendar) {
      list.push({
        id: "calendar-missing",
        title: "Holiday calendar missing",
        description: `${orgMissingCalendar.name} has no calendar, so leave and attendance cannot calculate.`,
        buttonLabel: "Assign Calendar",
        href: "/platform/calendars",
      });
    }

    // 2. Email server - only if SMTP is not configured
    const isSmtpConfigured =
      overview?.smtpConfigured ?? Boolean(smtp.host && (smtp.passwordSet || smtp.password));
    if (!isSmtpConfigured) {
      list.push({
        id: "email-unconfigured",
        title: "Email server not configured",
        description:
          "Set up SMTP server so invitations, sign-in codes and notifications can be sent.",
        buttonLabel: "Configure Email",
        href: "/platform/email",
      });
    }

    // 3. Backfill with any other real server alerts if available
    if (overview?.alerts) {
      for (const a of overview.alerts) {
        if (!list.some((existing) => existing.id === a.id)) {
          list.push({
            id: a.id,
            title: a.title,
            description: a.message,
            buttonLabel: a.hrefLabel || "Review",
            href: a.href,
          });
        }
      }
    }

    return list;
  }, [orgs, overview?.alerts, overview?.smtpConfigured, smtp]);

  // Entity Analytics items
  const entitiesList = useMemo(() => {
    return buildEntitiesList(orgs, overview?.activity.entities);
  }, [orgs, overview?.activity.entities]);

  const filteredEntities = useMemo(() => {
    if (!entitySearch.trim()) return entitiesList;
    const q = entitySearch.toLowerCase();
    return entitiesList.filter((e) => e.name.toLowerCase().includes(q));
  }, [entitiesList, entitySearch]);

  return (
    <div className="figma-overview-page">
      {/* Page Header */}
      <div className="figma-page-header">
        <h1>Overview</h1>
        <p>
          Monitor organization health, workforce growth, and setup actions that need your attention.
        </p>
      </div>

      {/* KPI Cards Row (2 Large Cards side by side) */}
      <div className="figma-kpi-grid">
        {/* Card 1: Total entities */}
        <div className="figma-kpi-card">
          <div className="figma-kpi-box-left">
            <div className="figma-kpi-icon-box figma-icon-entities">
              <IconBuilding width={22} height={22} />
            </div>
          </div>
          <div className="figma-kpi-box-right">
            <div className="figma-kpi-header-row">
              <span className="figma-kpi-label">Total entities</span>
              <span className="figma-kpi-pill figma-pill-positive">{activeEntities} active</span>
            </div>
            <div className="figma-kpi-count">{totalEntities}</div>
            <div className="figma-kpi-subtext">
              {activeEntities} active
              {settingUpEntities > 0 ? ` · ${settingUpEntities} still setting up` : ""}
            </div>
          </div>
        </div>

        {/* Card 2: Employee headcount */}
        <div className="figma-kpi-card">
          <div className="figma-kpi-box-left">
            <div className="figma-kpi-icon-box figma-icon-headcount">
              <IconUsers width={22} height={22} />
            </div>
          </div>
          <div className="figma-kpi-box-right">
            <div className="figma-kpi-header-row">
              <span className="figma-kpi-label">Employee headcount</span>
              <span className="figma-kpi-pill figma-pill-positive">
                {pendingInvites > 0 ? `+${pendingInvites} pending` : "Active"}
              </span>
            </div>
            <div className="figma-kpi-count">{employees}</div>
            <div className="figma-kpi-subtext">
              {pendingInvites > 0
                ? `${pendingInvites} pending invites`
                : `${employees} total active`}
            </div>
          </div>
        </div>
      </div>

      {/* Main 2-Column Grid */}
      <div className="figma-dashboard-grid">
        {/* Left Column: Needs Attention & Bar Chart */}
        <div className="figma-col-left">
          {/* Needs your attention Card */}
          <div className="figma-card figma-attention-card">
            <div className="figma-card-header">
              <h2>Needs your attention</h2>
              <p>
                {attentionItems.length > 0
                  ? `${attentionItems.length} action${attentionItems.length === 1 ? "" : "s"} require organization attention.`
                  : "All systems operational. No actions require attention."}
              </p>
            </div>
            <div className="figma-attention-list">
              {attentionItems.length > 0 ? (
                attentionItems.map((item) => (
                  <div key={item.id} className="figma-attention-item">
                    <div className="figma-attention-content">
                      <strong className="figma-attention-title">{item.title}</strong>
                      <span className="figma-attention-desc">{item.description}</span>
                    </div>
                    <Link to={item.href} className="figma-btn-outline">
                      {item.buttonLabel}
                    </Link>
                  </div>
                ))
              ) : (
                <div
                  style={{
                    padding: "1.25rem",
                    color: "#64748b",
                    fontSize: "0.875rem",
                    textAlign: "center",
                  }}
                >
                  All systems operational. No actions require attention.
                </div>
              )}
            </div>
          </div>

          {/* Employee Headcount Vertical Bar Chart Card */}
          <div className="figma-card figma-chart-card">
            <div className="figma-card-header figma-chart-header">
              <div className="figma-chart-titles">
                <h2>Employee headcount</h2>
                <p>Active employees across your organization over time</p>
              </div>
              <div className="figma-chart-filters">
                <div className="figma-filter-group">
                  <span className="figma-filter-label">Time period</span>
                  <div className="figma-select-wrapper">
                    <select
                      id="figma-range-select"
                      value={range}
                      onChange={(e) => setRange(e.target.value as OverviewRange)}
                      className="figma-select"
                    >
                      {RANGE_OPTIONS.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <IconChevronDown className="figma-select-chevron" width={12} height={12} />
                  </div>
                </div>
                <div className="figma-filter-group">
                  <span className="figma-filter-label">Entities</span>
                  <div className="figma-select-wrapper">
                    <select
                      id="figma-entity-select"
                      value={chartEntity}
                      onChange={(e) => setChartEntity(e.target.value)}
                      className="figma-select"
                    >
                      <option value="all">All Entities</option>
                      {orgs.map((org) => (
                        <option key={org.id} value={org.id}>
                          {org.name}
                        </option>
                      ))}
                    </select>
                    <IconChevronDown className="figma-select-chevron" width={12} height={12} />
                  </div>
                </div>
              </div>
            </div>

            <div className="figma-card-body">
              <FigmaHeadcountBarChart
                series={overview?.activity.entityTrends ?? []}
                loading={loading && !overview}
                entityId={chartEntity}
              />
            </div>
          </div>
        </div>

        {/* Right Column: Setup Progress & Entity Analytics */}
        <div className="figma-col-right">
          {/* Setup Progress Card */}
          <div className="figma-card figma-progress-card">
            <div className="figma-card-header figma-progress-header">
              <div className="figma-progress-titles">
                <h2>Setup progress</h2>
                <p>
                  {doneCount} of {steps.length} essential steps complete
                </p>
              </div>
              <span className="figma-progress-percent">{progressPercent}%</span>
            </div>

            <div className="figma-progress-track">
              <div className="figma-progress-fill" style={{ width: `${progressPercent}%` }} />
            </div>

            <div className="figma-steps-list">
              {steps.map((step) => (
                <Link key={step.id} to={step.href} className="figma-step-row">
                  <div className="figma-step-left">
                    {step.done ? (
                      <span className="figma-step-check">✓</span>
                    ) : (
                      <IconCircle className="figma-step-open" width={14} height={14} />
                    )}
                    <span className={`figma-step-name ${step.done ? "is-done" : ""}`}>
                      {step.label}
                    </span>
                  </div>

                  {step.done ? (
                    <IconChevronRight className="figma-step-chevron" width={14} height={14} />
                  ) : (
                    <span className="figma-step-action-link">{step.actionLabel}</span>
                  )}
                </Link>
              ))}
            </div>
          </div>

          {/* Entity Analytics Card */}
          <div className="figma-card figma-analytics-card">
            <div className="figma-card-header figma-analytics-header">
              <div className="figma-analytics-titles">
                <h2>Entity analytics</h2>
                <p>Entity readiness and workforce status</p>
              </div>
              <Link to="/platform/organizations" className="figma-link-viewall">
                View all
              </Link>
            </div>

            {/* Search Box */}
            <div className="figma-search-wrap">
              <IconSearch className="figma-search-icon" width={16} height={16} />
              <input
                type="text"
                placeholder="Search entities..."
                value={entitySearch}
                onChange={(e) => setEntitySearch(e.target.value)}
                className="figma-search-input"
              />
            </div>

            {/* Entities List */}
            <div className="figma-entity-rows">
              {filteredEntities.map((entity) => (
                <div
                  key={entity.id}
                  className="figma-entity-row"
                  onClick={() => navigate(`/platform/organizations?entity=${entity.id}`)}
                  role="button"
                  tabIndex={0}
                >
                  <div className="figma-entity-info">
                    <strong className="figma-entity-name">{entity.name}</strong>
                    <span className="figma-entity-subtext">{entity.subtext}</span>
                  </div>
                  <span
                    className={`figma-status-badge is-${entity.status.toLowerCase().replace(/\s+/g, "-")}`}
                  >
                    {entity.status}
                  </span>
                </div>
              ))}
              {filteredEntities.length === 0 ? (
                <div style={{ textAlign: "center", padding: "28px 12px" }}>
                  <p className="figma-empty-search" style={{ margin: "0 0 8px" }}>
                    {orgs.length === 0
                      ? "No entities yet. Add your first entity"
                      : "No matching entities found."}
                  </p>
                  {orgs.length === 0 ? (
                    <Link
                      to="/platform/organizations"
                      className="figma-link-viewall"
                      style={{ fontWeight: 600, display: "inline-block" }}
                    >
                      Go to Entities →
                    </Link>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Vertical Bar Chart with rounded tops matching Figma design
 */
function niceHeadcountMax(value: number) {
  const stepSize = Math.max(1, value / 4);
  const magnitude = 10 ** Math.floor(Math.log10(stepSize));
  const normalized = stepSize / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude * 4;
}

function FigmaHeadcountBarChart({
  series,
  loading,
  entityId,
}: {
  series: EntityTrendSeries[];
  loading: boolean;
  entityId: string;
}) {
  const plotAreaRef = useRef<HTMLDivElement>(null);
  const [containerDimensions, setContainerDimensions] = useState<{ width: number; height: number }>(
    {
      width: 560,
      height: 240,
    },
  );
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  useEffect(() => {
    const el = plotAreaRef.current;
    if (!el) return;

    const measure = () => {
      const w = Math.floor(el.clientWidth);
      const h = Math.floor(el.clientHeight);
      if (w > 0 && h > 0) {
        setContainerDimensions((prev) => {
          if (Math.abs(prev.width - w) < 2 && Math.abs(prev.height - h) < 2) {
            return prev;
          }
          return { width: w, height: h };
        });
      }
    };

    measure();

    if (typeof ResizeObserver !== "undefined") {
      const ro = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.floor(entry.contentRect.width);
          const h = Math.floor(entry.contentRect.height);
          if (w > 0 && h > 0) {
            setContainerDimensions((prev) => {
              if (Math.abs(prev.width - w) < 2 && Math.abs(prev.height - h) < 2) {
                return prev;
              }
              return { width: w, height: h };
            });
          }
        }
      });
      ro.observe(el);
      return () => ro.disconnect();
    }
  }, []);

  const activeSeries = useMemo(
    () => (entityId === "all" ? series : series.filter((s) => s.id === entityId)),
    [series, entityId],
  );

  const chartData = useMemo(() => {
    if (!series.length || !series[0]?.points?.length) {
      return [];
    }
    const timeline = series[0].points;

    if (timeline.length <= 7) {
      return timeline.map((pt, i) => ({
        date: pt.label || pt.date.slice(5),
        employees: activeSeries.reduce((sum, s) => sum + (s.points[i]?.employees ?? 0), 0),
      }));
    }

    const indices = [
      0,
      Math.round((timeline.length - 1) * (1 / 6)),
      Math.round((timeline.length - 1) * (2 / 6)),
      Math.round((timeline.length - 1) * (3 / 6)),
      Math.round((timeline.length - 1) * (4 / 6)),
      Math.round((timeline.length - 1) * (5 / 6)),
      timeline.length - 1,
    ];

    const uniqueIndices = Array.from(new Set(indices));

    return uniqueIndices.map((i) => {
      const pt = timeline[i]!;
      const count = activeSeries.reduce((sum, s) => sum + (s.points[i]?.employees ?? 0), 0);
      return {
        date: pt.label || pt.date.slice(5),
        employees: count,
      };
    });
  }, [series, activeSeries]);

  const maxEmployees = Math.max(0, ...chartData.map((d) => d.employees));
  const top = maxEmployees > 0 ? niceHeadcountMax(maxEmployees) : 4;
  const rawTicks = [top, Math.round(top * 0.75), Math.round(top * 0.5), Math.round(top * 0.25), 0];
  const yTicks = Array.from(new Set(rawTicks));
  const latestPoint = chartData[chartData.length - 1];
  const latestCount = latestPoint?.employees ?? 0;
  const latestDate = latestPoint?.date ?? "Latest";

  const SVG_WIDTH = Math.max(340, containerDimensions.width);
  const SVG_HEIGHT = Math.max(200, Math.min(260, containerDimensions.height));
  const PADDING_LEFT = 32;
  const PADDING_BOTTOM = 28;
  const PADDING_TOP = 16;
  const PADDING_RIGHT = 32;

  const chartWidth = SVG_WIDTH - PADDING_LEFT - PADDING_RIGHT;
  const chartHeight = SVG_HEIGHT - PADDING_TOP - PADDING_BOTTOM;
  const baselineY = PADDING_TOP + chartHeight;

  const barCount = Math.max(1, chartData.length);
  const barWidth = Math.min(48, Math.max(22, (chartWidth / barCount) * 0.52));
  const barGap = (chartWidth - barWidth * barCount) / (barCount + 1);

  if (loading) {
    return <div className="figma-chart-loading">Loading headcount trends…</div>;
  }

  if (!chartData.length) {
    return (
      <div
        className="sa-chart-empty"
        style={{ padding: "40px 20px", textAlign: "center", color: "#64748b" }}
      >
        <strong>No headcount activity yet</strong>
        <p style={{ margin: "6px 0 0", fontSize: 13 }}>
          Add an entity and invite employees to see the trend here.
        </p>
      </div>
    );
  }

  return (
    <div className="figma-bar-chart-container">
      <div ref={plotAreaRef} className="figma-bar-chart-plot-area">
        <svg
          className="figma-bar-chart-svg"
          viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
          preserveAspectRatio="none"
        >
          {yTicks.map((tick) => {
            const y = PADDING_TOP + chartHeight - (tick / top) * chartHeight;
            const isBaseline = tick === 0;
            return (
              <g key={tick} className="figma-chart-grid-line">
                <line
                  x1={PADDING_LEFT}
                  x2={SVG_WIDTH - PADDING_RIGHT}
                  y1={y}
                  y2={y}
                  stroke={isBaseline ? "#cbd5e1" : "#f1f5f9"}
                  strokeWidth={isBaseline ? "1.25" : "1"}
                />
                <text
                  x={PADDING_LEFT - 8}
                  y={y + 4}
                  textAnchor="end"
                  className="figma-chart-y-text"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {chartData.map((item, idx) => {
            const x = PADDING_LEFT + barGap + idx * (barWidth + barGap);
            const barHeight = top > 0 ? (item.employees / top) * chartHeight : 0;
            const displayHeight = item.employees > 0 ? Math.max(4, barHeight) : 0;
            const y = baselineY - displayHeight;
            const isHovered = hoverIndex === idx;
            const r = item.employees > 0 ? Math.min(6, displayHeight / 2, barWidth / 2) : 0;

            // Bars start anchored flat on the baseline line (y=0) with rounded top corners
            const barPath =
              displayHeight > 0
                ? `M ${x} ${baselineY} L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} L ${x + barWidth - r} ${y} Q ${x + barWidth} ${y} ${x + barWidth} ${y + r} L ${x + barWidth} ${baselineY} Z`
                : "";

            return (
              <g
                key={item.date + idx}
                className="figma-bar-group"
                onMouseEnter={() => setHoverIndex(idx)}
                onMouseLeave={() => setHoverIndex(null)}
                style={{ cursor: "pointer" }}
              >
                {/* Transparent hitbox for smooth hovering */}
                <rect
                  x={x - barGap / 2}
                  y={PADDING_TOP}
                  width={barWidth + barGap}
                  height={chartHeight + 25}
                  fill="transparent"
                />
                {displayHeight > 0 ? (
                  <path d={barPath} className={`figma-bar-rect ${isHovered ? "is-hovered" : ""}`} />
                ) : null}
                <text
                  x={x + barWidth / 2}
                  y={baselineY + 18}
                  textAnchor="middle"
                  className="figma-chart-x-text"
                >
                  {item.date}
                </text>
              </g>
            );
          })}
        </svg>

        {hoverIndex !== null && chartData[hoverIndex] ? (
          <div className="figma-chart-tooltip-badge">
            <span>{chartData[hoverIndex].date}: </span>
            <strong>{chartData[hoverIndex].employees} employees</strong>
          </div>
        ) : null}
      </div>

      <div className="figma-chart-legend">
        <span className="figma-legend-dot" />
        <span className="figma-legend-text">
          {latestCount} employees as of {latestDate}
        </span>
      </div>
    </div>
  );
}
