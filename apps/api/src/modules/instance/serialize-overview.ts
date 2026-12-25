import type {
  EntityActivity,
  EntityTrendSeries,
  OverviewAlert,
  OverviewRange,
  TrendPoint,
} from "./overview.js";

export type OverviewActivityItem = {
  id: string;
  kind: "join" | "invite" | "entity" | "email";
  name: string | null;
  message: string;
  at: string;
  initials: string | null;
};

export type PlatformOverviewDto = {
  greetingName: string;
  smtpConfigured: boolean;
  structureConfigured: boolean;
  googleConfigured: boolean;
  alerts: OverviewAlert[];
  stats: {
    totalEntities: number;
    entitiesThisMonth: number;
    activeEmployees: number;
    employeesThisMonth: number;
    employeeGrowthPercent: number;
    pendingInvites: number;
    invitesNeedingAttention: number;
    systemStatus: "operational" | "attention";
    systemStatusDetail: string;
  };
  activity: {
    range: OverviewRange;
    trend: TrendPoint[];
    entityTrends: EntityTrendSeries[];
    entities: EntityActivity[];
  };
  recentActivity: OverviewActivityItem[];
};

export const serializePlatformOverview = (data: PlatformOverviewDto): PlatformOverviewDto => ({
  greetingName: data.greetingName,
  smtpConfigured: data.smtpConfigured,
  structureConfigured: data.structureConfigured,
  googleConfigured: data.googleConfigured,
  alerts: data.alerts.map((alert) => ({
    id: alert.id,
    severity: alert.severity,
    title: alert.title,
    message: alert.message,
    href: alert.href,
    hrefLabel: alert.hrefLabel,
  })),
  stats: {
    totalEntities: data.stats.totalEntities,
    entitiesThisMonth: data.stats.entitiesThisMonth,
    activeEmployees: data.stats.activeEmployees,
    employeesThisMonth: data.stats.employeesThisMonth,
    employeeGrowthPercent: data.stats.employeeGrowthPercent,
    pendingInvites: data.stats.pendingInvites,
    invitesNeedingAttention: data.stats.invitesNeedingAttention,
    systemStatus: data.stats.systemStatus,
    systemStatusDetail: data.stats.systemStatusDetail,
  },
  activity: {
    range: data.activity.range,
    trend: data.activity.trend.map((point) => ({
      date: point.date,
      label: point.label,
      employees: point.employees,
      invitations: point.invitations,
    })),
    entityTrends: data.activity.entityTrends.map((series) => ({
      id: series.id,
      name: series.name,
      points: series.points.map((point) => ({
        date: point.date,
        label: point.label,
        employees: point.employees,
      })),
    })),
    entities: data.activity.entities.map((entity) => ({
      id: entity.id,
      name: entity.name,
      employees: entity.employees,
      invitations: entity.invitations,
    })),
  },
  recentActivity: data.recentActivity.map((item) => ({
    id: item.id,
    kind: item.kind,
    name: item.name,
    message: item.message,
    at: item.at,
    initials: item.initials,
  })),
});
