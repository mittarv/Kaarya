import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { readUser } from "../../lib/auth";
import { isPlaceholderOrganizationName } from "../../lib/organization-name";
import AdminPageHeader from "./AdminPageHeader";
import { usePlatform } from "./PlatformContext";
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
  { id: "7d", label: "7 days" },
  { id: "30d", label: "Past 30 days" },
  { id: "year", label: "Year to date · monthly" },
];

export default function PlatformOverviewPage() {
  const { orgs, smtp, google, instanceGoogleConfigured, setError } = usePlatform();
  const navigate = useNavigate();
  const [overview, setOverview] = useState<PlatformOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [range, setRange] = useState<OverviewRange>("30d");
  const [policyPublished, setPolicyPublished] = useState(false);
  const [adminCount, setAdminCount] = useState(1);
  const [chartEntity, setChartEntity] = useState("all");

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

  const activeEntities = orgs.filter((org) => org.status === "ACTIVE").length;
  const deactivated = orgs.filter((org) => org.status !== "ACTIVE").length;
  const employees = overview?.activity.entities.reduce((sum, row) => sum + row.employees, 0) ?? 0;
  const pending = overview?.stats.pendingInvites ?? 0;
  const alerts = overview?.alerts ?? [];
  const user = readUser();
  const calendarsAttached =
    orgs.length > 0 && orgs.every((org) => (org.holidayCalendars?.length ?? 0) > 0);
  const steps: Array<{ label: string; done: boolean; hint?: string; href: string }> = [
    {
      label: "Email server connected",
      done: Boolean(overview?.smtpConfigured || smtp.passwordSet),
      href: "/platform/email",
    },
    {
      label: "Google sign-in connected",
      done: Boolean(instanceGoogleConfigured || google.secretSet || google.relayConfigured),
      href: "/platform/authentication",
    },
    {
      label: "Brand colors set",
      done: Boolean(
        user?.organizationName && !isPlaceholderOrganizationName(user.organizationName),
      ),
      href: "/platform/branding",
    },
    {
      label: "Add your first entity",
      done: orgs.length > 0,
      href: "/platform/organizations?add=1",
    },
    {
      label: "Attach a holiday calendar to every entity",
      done: calendarsAttached,
      href: "/platform/calendars",
    },
    {
      label: "Publish a policy",
      done: policyPublished,
      href: policyPublished ? "/platform/policies" : "/platform/policies?create=1",
    },
    {
      label: "Add a second owner",
      done: adminCount > 1,
      hint: "Recommended so access isn't tied to one person.",
      href: "/platform/uam",
    },
  ];
  const doneCount = steps.filter((step) => step.done).length;

  return (
    <div className="overview-page">
      <AdminPageHeader
        title="Overview"
        actions={
          <Link className="btn admin-btn-primary" to="/platform/organizations?add=1">
            Add entity
          </Link>
        }
      />

      <div className="admin-page-body">
        <div className="sa-kpis" aria-busy={loading}>
          <div className="sa-kpi">
            Active entities<b>{overview ? activeEntities : "—"}</b>
            {deactivated > 0 ? <small className="sa-mute">{deactivated} deactivated</small> : null}
          </div>
          <div className="sa-kpi">
            Employees<b>{overview ? employees : "—"}</b>
          </div>
          <div className="sa-kpi">
            Pending invites<b>{overview ? pending : "—"}</b>
          </div>
        </div>

        <div className="sa-cols">
          <div style={{ minWidth: 0 }}>
            <div className="admin-card">
              <div
                className="sa-card-head"
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <h2>Employee headcount</h2>
                  <p>
                    {range === "year"
                      ? "Monthly headcount from January to today."
                      : `Daily headcount over the past ${range === "7d" ? "7" : "30"} days. A flat line means the count stayed the same.`}
                  </p>
                </div>
                <div className="sa-seg" role="group" aria-label="Range">
                  {RANGE_OPTIONS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={range === option.id}
                      onClick={() => setRange(option.id)}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="sa-card-body">
                <HeadcountChart
                  series={overview?.activity.entityTrends ?? []}
                  loading={loading && !overview}
                  entityId={chartEntity}
                  onEntity={setChartEntity}
                />
              </div>
            </div>
            <div className="admin-card" style={{ marginTop: 16 }}>
              <div className="sa-card-head sa-card-head-row">
                <h2>Entities</h2>
                <Link className="btn sa-btn-sm" to="/platform/organizations">
                  View all
                </Link>
              </div>
              <div className="sa-table-wrap">
                <table className="sa-table">
                  <thead>
                    <tr>
                      <th>Entity</th>
                      <th>Administrator</th>
                      <th>Calendars</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orgs.slice(0, 5).map((org) => {
                      const admin = org.memberships?.[0]?.user;
                      const calendars = (org.holidayCalendars ?? [])
                        .map((row) => row.name || `${row.country} ${row.year}`)
                        .join(", ");
                      return (
                        <tr
                          key={org.id}
                          className="is-clickable"
                          onClick={() => navigate(`/platform/organizations?entity=${org.id}`)}
                        >
                          <td>
                            <div className="sa-person">
                              <span className="sa-avatar">{initials(org.name)}</span>
                              {org.name}
                            </div>
                          </td>
                          <td>
                            {admin
                              ? `${admin.firstName} ${admin.lastName}`.trim() || admin.email
                              : "Invite pending"}
                            {admin?.email ? <small>{admin.email}</small> : null}
                          </td>
                          <td>{calendars || "None attached"}</td>
                        </tr>
                      );
                    })}
                    {!orgs.length ? (
                      <tr>
                        <td colSpan={3}>No entities yet.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div>
            <div className="admin-card">
              <div className="sa-card-head">
                <h2>Needs attention</h2>
                <p>{alerts.length ? `${alerts.length} things to review.` : "Nothing waiting."}</p>
              </div>
              <div className="sa-card-body">
                {alerts.length ? (
                  alerts.map((alert) => (
                    <div className="sa-item" key={alert.id}>
                      <span
                        className={`sa-ic ${alert.severity === "warning" ? "is-warn" : "is-ok"}`}
                      >
                        !
                      </span>
                      <div className="sa-item-copy">
                        {alert.title}
                        <small>{alert.message}</small>
                      </div>
                      <Link className="btn sa-btn-sm" to={alert.href}>
                        {alert.hrefLabel}
                      </Link>
                    </div>
                  ))
                ) : (
                  <p className="sa-mute">No open alerts.</p>
                )}
              </div>
            </div>
            <div className="admin-card" style={{ marginTop: 16 }}>
              <div className="sa-card-head">
                <h2>Setup progress</h2>
                <p>
                  {doneCount} of {steps.length} complete
                </p>
              </div>
              <div className="sa-card-body">
                <div className="sa-progress">
                  <i style={{ width: `${(doneCount / steps.length) * 100}%` }} />
                </div>
                {steps.map((step) => (
                  <div className="sa-item" key={step.label}>
                    <span className={`sa-ic ${step.done ? "is-ok" : "is-open"}`}>
                      {step.done ? "✓" : ""}
                    </span>
                    <div
                      className="sa-item-copy"
                      style={step.done ? { color: "var(--sa-mute)" } : undefined}
                    >
                      <Link className="sa-step-link" to={step.href}>
                        {step.label}
                      </Link>
                      {!step.done && step.hint ? <small>{step.hint}</small> : null}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function HeadcountChart({
  series,
  loading,
  entityId,
  onEntity,
}: {
  series: EntityTrendSeries[];
  loading: boolean;
  entityId: string;
  onEntity: (id: string) => void;
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  if (loading) return <p className="admin-loading">Loading activity…</p>;
  const timeline = series[0]?.points ?? [];
  if (!timeline.length || !series.length) {
    return (
      <div className="sa-chart-empty">
        <span className="sa-chart-empty-icon" aria-hidden="true">
          ↗
        </span>
        <strong>No headcount activity yet</strong>
        <span>Add an entity and invite employees to see the trend here.</span>
      </div>
    );
  }

  const activeEntityId = series.some((row) => row.id === entityId) ? entityId : "all";
  const visible =
    activeEntityId === "all" ? series : series.filter((row) => row.id === activeEntityId);
  const totals = timeline.map((_, index) =>
    visible.reduce((sum, row) => sum + (row.points[index]?.employees ?? 0), 0),
  );
  const top = niceHeadcountMax(Math.max(1, ...totals));
  const W = 720;
  const H = 300;
  const L = 52;
  const B = 34;
  const T = 18;
  const R = 16;
  const plotWidth = W - L - R;
  const plotHeight = H - T - B;
  const xFor = (index: number) =>
    L + (timeline.length === 1 ? plotWidth / 2 : (index / (timeline.length - 1)) * plotWidth);
  const yFor = (value: number) => T + plotHeight - (value / top) * plotHeight;
  const linePath = totals
    .map((value, index) => {
      if (index === 0) return `M${xFor(index)},${yFor(value)}`;
      return `L${xFor(index)},${yFor(totals[index - 1])} L${xFor(index)},${yFor(value)}`;
    })
    .join(" ");
  const labelStep = Math.max(1, Math.ceil(timeline.length / 6));
  const selectedIndex = activeIndex !== null && activeIndex < timeline.length ? activeIndex : null;
  const activePoint = selectedIndex === null ? null : timeline[selectedIndex];
  const activeValue = selectedIndex === null ? null : totals[selectedIndex];
  const tooltipLeft = selectedIndex === null ? 50 : (xFor(selectedIndex) / W) * 100;
  const tooltipTop =
    selectedIndex === null ? 0 : Math.max(8, (yFor(totals[selectedIndex]) / H) * 100);

  return (
    <div className="sa-headcount-chart">
      <div className="sa-chart-toolbar">
        <div className="sa-chart-summary">
          <span>{activeEntityId === "all" ? "Total employees" : "Employees"}</span>
          <strong>{totals[totals.length - 1].toLocaleString()}</strong>
          <small>{timeline[timeline.length - 1]?.label ?? "Latest"}</small>
        </div>
        <label className="sa-chart-filter">
          <span>Entity</span>
          <select
            aria-label="Entity"
            value={activeEntityId}
            onChange={(event) => onEntity(event.target.value)}
          >
            <option value="all">All entities</option>
            {series.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="sa-chart-frame">
        <svg
          className="sa-chart"
          viewBox={`0 0 ${W} ${H}`}
          role="group"
          aria-label={`${activeEntityId === "all" ? "Total" : visible[0]?.name} employee headcount trend`}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((fraction) => {
            const value = top * fraction;
            const y = yFor(value);
            return (
              <g key={fraction}>
                <line className="sa-chart-grid" x1={L} x2={W - R} y1={y} y2={y} />
                <text className="sa-chart-y-label" x={L - 12} y={y + 4} textAnchor="end">
                  {Math.round(value).toLocaleString()}
                </text>
              </g>
            );
          })}
          <path className="sa-chart-line" d={linePath} />
          {selectedIndex !== null ? (
            <line
              className="sa-chart-crosshair"
              x1={xFor(selectedIndex)}
              x2={xFor(selectedIndex)}
              y1={T}
              y2={T + plotHeight}
            />
          ) : null}
          {timeline.map((point, index) => (
            <g key={point.date}>
              {index % labelStep === 0 || index === timeline.length - 1 ? (
                <text className="sa-chart-x-label" x={xFor(index)} y={H - 8} textAnchor="middle">
                  {point.label}
                </text>
              ) : null}
              {index % labelStep === 0 || index === timeline.length - 1 ? (
                <circle
                  className="sa-chart-point"
                  cx={xFor(index)}
                  cy={yFor(totals[index])}
                  r={4}
                />
              ) : null}
              <circle
                className="sa-chart-hit-area"
                cx={xFor(index)}
                cy={yFor(totals[index])}
                r={12}
                tabIndex={0}
                role="img"
                aria-label={`${point.label}: ${totals[index].toLocaleString()} employees`}
                onFocus={() => setActiveIndex(index)}
                onBlur={() => setActiveIndex(null)}
                onPointerEnter={() => setActiveIndex(index)}
                onPointerLeave={() => setActiveIndex(null)}
              />
              {activeIndex === index ? (
                <circle
                  className="sa-chart-active-point"
                  cx={xFor(index)}
                  cy={yFor(totals[index])}
                  r={5}
                />
              ) : null}
            </g>
          ))}
        </svg>
        {activePoint && activeValue !== null ? (
          <div
            className="sa-chart-tooltip"
            style={{ left: `${Math.min(86, Math.max(14, tooltipLeft))}%`, top: `${tooltipTop}%` }}
            role="status"
          >
            <span>{activePoint.label}</span>
            <strong>{activeValue.toLocaleString()} employees</strong>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function niceHeadcountMax(value: number) {
  const stepSize = Math.max(1, value / 4);
  const magnitude = 10 ** Math.floor(Math.log10(stepSize));
  const normalized = stepSize / magnitude;
  const step = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  return step * magnitude * 4;
}
