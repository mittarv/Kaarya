export const OVERVIEW_RANGES = ["7d", "30d", "year"] as const;
export type OverviewRange = (typeof OVERVIEW_RANGES)[number];

export const ACTIVE_EMPLOYMENT_STATUSES = new Set(["active", "on_leave"]);

export const isActiveEmployment = (status: string) =>
  ACTIVE_EMPLOYMENT_STATUSES.has(status.trim().toLowerCase());

export const startOfUtcDay = (value: Date) => {
  const start = new Date(value);
  start.setUTCHours(0, 0, 0, 0);
  return start;
};

export const startOfUtcMonth = (value: Date) =>
  new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), 1));

export const startOfUtcYear = (value: Date) => new Date(Date.UTC(value.getUTCFullYear(), 0, 1));

export const overviewRangeStart = (range: OverviewRange, now: Date) => {
  if (range === "7d") {
    const start = startOfUtcDay(now);
    start.setUTCDate(start.getUTCDate() - 6);
    return start;
  }
  if (range === "year") {
    return startOfUtcYear(now);
  }
  const start = startOfUtcDay(now);
  start.setUTCDate(start.getUTCDate() - 29);
  return start;
};

const utcDateKey = (value: Date) => value.toISOString().slice(0, 10);

const addUtcDays = (value: Date, days: number) => {
  const next = new Date(value);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
};

const formatDayLabel = (value: Date) =>
  value.toLocaleString("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" });

const formatMonthLabel = (value: Date) =>
  value.toLocaleString("en-GB", { month: "short", timeZone: "UTC" });

export type TrendPoint = {
  date: string;
  label: string;
  employees: number;
  invitations: number;
};

export type EntityActivity = {
  id: string;
  name: string;
  employees: number;
  invitations: number;
};

export type EntityTrendPoint = {
  date: string;
  label: string;
  employees: number;
};

export type EntityTrendSeries = {
  id: string;
  name: string;
  points: EntityTrendPoint[];
};

type DatedRow = { createdAt: Date };

const countOnOrBefore = (rows: DatedRow[], end: Date) =>
  rows.reduce((total, row) => (row.createdAt.getTime() <= end.getTime() ? total + 1 : total), 0);

export const buildTrend = (input: {
  range: OverviewRange;
  now: Date;
  employeesBeforeRange: number;
  invitationsBeforeRange: number;
  employeeEvents: DatedRow[];
  invitationEvents: DatedRow[];
}): TrendPoint[] => {
  const rangeStart = overviewRangeStart(input.range, input.now);
  const end = startOfUtcDay(input.now);

  if (input.range === "year") {
    const points: TrendPoint[] = [];
    const lastMonth = input.now.getUTCMonth();
    for (let month = 0; month <= lastMonth; month += 1) {
      const monthEnd = new Date(
        Date.UTC(input.now.getUTCFullYear(), month + 1, 0, 23, 59, 59, 999),
      );
      const bucketEnd = month === lastMonth ? input.now : monthEnd;
      points.push({
        date: `${input.now.getUTCFullYear()}-${String(month + 1).padStart(2, "0")}-01`,
        label: formatMonthLabel(new Date(Date.UTC(input.now.getUTCFullYear(), month, 1))),
        employees: input.employeesBeforeRange + countOnOrBefore(input.employeeEvents, bucketEnd),
        invitations:
          input.invitationsBeforeRange + countOnOrBefore(input.invitationEvents, bucketEnd),
      });
    }
    return points;
  }

  const points: TrendPoint[] = [];
  for (
    let cursor = new Date(rangeStart);
    cursor.getTime() <= end.getTime();
    cursor = addUtcDays(cursor, 1)
  ) {
    const bucketEnd = new Date(cursor);
    bucketEnd.setUTCHours(23, 59, 59, 999);
    const at = cursor.getTime() === end.getTime() ? input.now : bucketEnd;
    points.push({
      date: utcDateKey(cursor),
      label: formatDayLabel(cursor),
      employees: input.employeesBeforeRange + countOnOrBefore(input.employeeEvents, at),
      invitations: input.invitationsBeforeRange + countOnOrBefore(input.invitationEvents, at),
    });
  }
  return points;
};

export const buildEntityTrends = (input: {
  range: OverviewRange;
  now: Date;
  organizations: Array<{ id: string; name: string }>;
  memberships: Array<{ organizationId: string; createdAt: Date; employmentStatus: string }>;
}): EntityTrendSeries[] => {
  const rangeStart = overviewRangeStart(input.range, input.now);
  const activeRows = input.memberships.filter((row) => isActiveEmployment(row.employmentStatus));

  return input.organizations.map((org) => {
    const rows = activeRows.filter((row) => row.organizationId === org.id);
    const beforeRange = rows.filter((row) => row.createdAt.getTime() < rangeStart.getTime()).length;
    const inRange = rows.filter((row) => row.createdAt.getTime() >= rangeStart.getTime());
    const trend = buildTrend({
      range: input.range,
      now: input.now,
      employeesBeforeRange: beforeRange,
      invitationsBeforeRange: 0,
      employeeEvents: inRange.map((row) => ({ createdAt: row.createdAt })),
      invitationEvents: [],
    });
    return {
      id: org.id,
      name: org.name,
      points: trend.map((point) => ({
        date: point.date,
        label: point.label,
        employees: point.employees,
      })),
    };
  });
};

export const buildEntityActivity = (input: {
  organizations: Array<{ id: string; name: string }>;
  employeeCounts: Map<string, number>;
  invitationCounts: Map<string, number>;
}): EntityActivity[] =>
  input.organizations
    .map((org) => ({
      id: org.id,
      name: org.name,
      employees: input.employeeCounts.get(org.id) ?? 0,
      invitations: input.invitationCounts.get(org.id) ?? 0,
    }))
    .toSorted((a, b) => b.employees - a.employees || a.name.localeCompare(b.name));

export type OverviewAlert = {
  id: string;
  severity: "warning" | "info";
  title: string;
  message: string;
  href: string;
  hrefLabel: string;
};

export const buildOverviewAlerts = (input: {
  smtpConfigured: boolean;
  entityCount: number;
}): OverviewAlert[] => {
  const alerts: OverviewAlert[] = [];
  if (!input.smtpConfigured) {
    alerts.push({
      id: "smtp",
      severity: "warning",
      title: "SMTP is not configured",
      message:
        "Configure your organization’s SMTP settings to enable email delivery for invitations, authentication, and notifications.",
      href: "/platform/email",
      hrefLabel: "Configure email",
    });
  }
  if (input.entityCount === 0) {
    alerts.push({
      id: "entities",
      severity: input.smtpConfigured ? "info" : "warning",
      title: "No entities yet",
      message: "Onboard the first entity to assign an administrator and start hiring.",
      href: "/platform/organizations",
      hrefLabel: "Onboard entity",
    });
  }
  return alerts;
};

export const employeeGrowthPercent = (active: number, addedThisMonth: number) => {
  const previous = Math.max(active - addedThisMonth, 0);
  if (previous === 0) {
    return addedThisMonth > 0 ? 100 : 0;
  }
  return Math.round((addedThisMonth / previous) * 1000) / 10;
};

export const greetingNameOf = (user: { firstName?: string; lastName?: string; email?: string }) =>
  `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email || "Admin";
