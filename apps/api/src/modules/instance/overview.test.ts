import { describe, expect, it } from "vitest";
import {
  buildEntityActivity,
  buildEntityTrends,
  buildOverviewAlerts,
  buildTrend,
  employeeGrowthPercent,
  overviewRangeStart,
} from "./overview.js";
import { serializePlatformOverview } from "./serialize-overview.js";

describe("overviewRangeStart", () => {
  const now = new Date("2026-09-16T12:00:00.000Z");

  it("starts six days before for the 7-day range", () => {
    expect(overviewRangeStart("7d", now).toISOString()).toBe("2026-09-10T00:00:00.000Z");
  });

  it("starts 29 days before for the 30-day range", () => {
    expect(overviewRangeStart("30d", now).toISOString()).toBe("2026-08-18T00:00:00.000Z");
  });

  it("starts on 1 January for the year range", () => {
    expect(overviewRangeStart("year", now).toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("buildTrend", () => {
  it("accumulates employees and invitations across daily buckets", () => {
    const now = new Date("2026-09-16T15:00:00.000Z");
    const trend = buildTrend({
      range: "7d",
      now,
      employeesBeforeRange: 10,
      invitationsBeforeRange: 1,
      employeeEvents: [
        { createdAt: new Date("2026-09-12T08:00:00.000Z") },
        { createdAt: new Date("2026-09-16T10:00:00.000Z") },
      ],
      invitationEvents: [{ createdAt: new Date("2026-09-11T09:00:00.000Z") }],
    });

    expect(trend).toHaveLength(7);
    expect(trend[0]).toMatchObject({ date: "2026-09-10", employees: 10, invitations: 1 });
    expect(trend[1]).toMatchObject({ date: "2026-09-11", employees: 10, invitations: 2 });
    expect(trend[2]).toMatchObject({ date: "2026-09-12", employees: 11, invitations: 2 });
    expect(trend.at(-1)).toMatchObject({ date: "2026-09-16", employees: 12, invitations: 2 });
  });

  it("buckets this year by month", () => {
    const now = new Date("2026-03-10T12:00:00.000Z");
    const trend = buildTrend({
      range: "year",
      now,
      employeesBeforeRange: 0,
      invitationsBeforeRange: 0,
      employeeEvents: [{ createdAt: new Date("2026-02-04T00:00:00.000Z") }],
      invitationEvents: [],
    });
    expect(trend.map((point) => point.label)).toEqual(["Jan", "Feb", "Mar"]);
    expect(trend[0]?.employees).toBe(0);
    expect(trend[1]?.employees).toBe(1);
    expect(trend[2]?.employees).toBe(1);
  });
});

describe("buildEntityTrends", () => {
  it("builds separate cumulative employee series per entity", () => {
    const now = new Date("2026-09-16T15:00:00.000Z");
    const series = buildEntityTrends({
      range: "7d",
      now,
      organizations: [
        { id: "a", name: "Keka" },
        { id: "b", name: "Scambuster" },
      ],
      memberships: [
        {
          organizationId: "a",
          createdAt: new Date("2026-09-10T08:00:00.000Z"),
          employmentStatus: "active",
        },
        {
          organizationId: "b",
          createdAt: new Date("2026-09-16T10:00:00.000Z"),
          employmentStatus: "active",
        },
      ],
    });
    expect(series).toHaveLength(2);
    expect(series[0]?.name).toBe("Keka");
    expect(series[0]?.points.at(-1)?.employees).toBe(1);
    expect(series[1]?.points.at(-1)?.employees).toBe(1);
    expect(series[1]?.points[0]?.employees).toBe(0);
  });
});

describe("buildEntityActivity", () => {
  it("orders entities by employee count and fills missing values with zero", () => {
    const rows = buildEntityActivity({
      organizations: [
        { id: "a", name: "Northstar" },
        { id: "b", name: "Acme" },
      ],
      employeeCounts: new Map([["b", 12]]),
      invitationCounts: new Map([["a", 3]]),
    });
    expect(rows).toEqual([
      { id: "b", name: "Acme", employees: 12, invitations: 0 },
      { id: "a", name: "Northstar", employees: 0, invitations: 3 },
    ]);
  });
});

describe("buildOverviewAlerts", () => {
  it("warns when SMTP is missing", () => {
    const alerts = buildOverviewAlerts({ smtpConfigured: false, entityCount: 2 });
    expect(alerts.map((alert) => alert.id)).toEqual(["smtp"]);
    expect(alerts[0]?.href).toBe("/platform/email");
  });

  it("asks the admin to onboard when there are no entities", () => {
    const alerts = buildOverviewAlerts({ smtpConfigured: true, entityCount: 0 });
    expect(alerts.map((alert) => alert.id)).toEqual(["entities"]);
  });
});

describe("employeeGrowthPercent", () => {
  it("returns 100 when the first employees join this month", () => {
    expect(employeeGrowthPercent(8, 8)).toBe(100);
  });

  it("rounds to one decimal against last month's headcount", () => {
    expect(employeeGrowthPercent(248, 27)).toBe(12.2);
  });
});

describe("serializePlatformOverview", () => {
  it("returns only the public overview fields", () => {
    const dto = serializePlatformOverview({
      greetingName: "Ada",
      smtpConfigured: false,
      structureConfigured: false,
      googleConfigured: true,
      alerts: [
        {
          id: "smtp",
          severity: "warning",
          title: "SMTP is not configured",
          message: "Set up email.",
          href: "/platform/email",
          hrefLabel: "Configure email",
        },
      ],
      stats: {
        totalEntities: 1,
        entitiesThisMonth: 1,
        activeEmployees: 4,
        employeesThisMonth: 2,
        employeeGrowthPercent: 100,
        pendingInvites: 1,
        invitesNeedingAttention: 0,
        systemStatus: "attention",
        systemStatusDetail: "Email delivery is not configured",
      },
      activity: {
        range: "30d",
        trend: [{ date: "2026-09-16", label: "16 Sep", employees: 4, invitations: 1 }],
        entityTrends: [
          {
            id: "org-1",
            name: "Acme",
            points: [{ date: "2026-09-16", label: "16 Sep", employees: 4 }],
          },
        ],
        entities: [{ id: "org-1", name: "Acme", employees: 4, invitations: 1 }],
      },
      recentActivity: [
        {
          id: "join-1",
          kind: "join",
          name: "Neha Sharma",
          message: "joined Acme",
          at: "2026-09-16T10:42:00.000Z",
          initials: "NS",
        },
      ],
    });
    expect(Object.keys(dto).toSorted()).toEqual([
      "activity",
      "alerts",
      "googleConfigured",
      "greetingName",
      "recentActivity",
      "smtpConfigured",
      "stats",
      "structureConfigured",
    ]);
    expect(dto.stats.systemStatus).toBe("attention");
  });
});
