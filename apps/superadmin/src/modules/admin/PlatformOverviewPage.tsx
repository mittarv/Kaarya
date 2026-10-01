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
  { id: "30d", label: "30 days" },
  { id: "year", label: "This year" },
];

const BAR_COLORS = ["#2a9d8f", "#8a6fb5", "#2f5d86", "#d97706", "#db2777", "#0891b2"];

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
                  <h2>Headcount by entity</h2>
                  <p>Employees at the end of each point in the range.</p>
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
  if (loading) return <p className="admin-loading">Loading activity…</p>;
  const timeline = series[0]?.points ?? [];
  if (!timeline.length || !series.length) {
    return <p className="sa-mute">No entities yet. Add an entity to see employee headcount.</p>;
  }

  const visible = entityId === "all" ? series : series.filter((row) => row.id === entityId);
  const totals = timeline.map((_, index) =>
    visible.reduce((sum, row) => sum + (row.points[index]?.employees ?? 0), 0),
  );
  const max = Math.max(2, ...totals);
  const top = Math.ceil(max / 2) * 2;
  const W = 640;
  const H = 230;
  const L = 28;
  const B = 24;
  const T = 8;
  const R = 6;
  const bw = (W - L - R) / timeline.length;
  const g = Math.min(14, bw * 0.3);
  const labelStep = Math.max(1, Math.ceil(timeline.length / 6));

  return (
    <>
      <svg
        className="sa-chart"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Stacked bar chart of headcount by entity"
      >
        {[0, top / 2, top].map((value) => {
          const y = H - B - ((H - B - T) * value) / top;
          return (
            <g key={value}>
              <line x1={L} x2={W - R} y1={y} y2={y} stroke="var(--sa-line)" />
              <text x={L - 6} y={y + 4} textAnchor="end">
                {value}
              </text>
            </g>
          );
        })}
        {timeline.map((point, index) => {
          let y = H - B;
          const x = L + index * bw + g / 2;
          return (
            <g key={point.date}>
              {visible.map((row) => {
                const value = row.points[index]?.employees ?? 0;
                const h = ((H - B - T) * value) / top;
                if (h <= 0) return null;
                y -= h;
                const color =
                  BAR_COLORS[series.findIndex((item) => item.id === row.id) % BAR_COLORS.length];
                return (
                  <rect key={row.id} x={x} y={y} width={bw - g} height={h} rx={2} fill={color} />
                );
              })}
              {index % labelStep === 0 || index === timeline.length - 1 ? (
                <text x={x + (bw - g) / 2} y={H - 6} textAnchor="middle">
                  {point.label}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      <label className="sa-chart-filter">
        Entity
        <select
          aria-label="Entity"
          value={series.some((row) => row.id === entityId) ? entityId : "all"}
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
    </>
  );
}
