import type { ComponentType, SVGProps } from "react";
import {
  IconAuthentication,
  IconCalendar,
  IconEmail,
  IconOrganizations,
  IconOverview,
} from "./icons";

export type AdminSectionId = "overview" | "email" | "authentication" | "organizations" | "holidays";

export type AdminNavItem = {
  id: AdminSectionId;
  path: string;
  label: string;
  description: string;
  breadcrumb: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
};

export const adminNav: AdminNavItem[] = [
  {
    id: "overview",
    path: "overview",
    label: "Overview",
    description: "Organization overview and key details.",
    breadcrumb: "Overview",
    Icon: IconOverview,
  },
  {
    id: "email",
    path: "email",
    label: "Email",
    // description: "Configure instance SMTP controls.",
    description: "Configure organization SMTP settings.",
    breadcrumb: "Email",
    Icon: IconEmail,
  },
  {
    id: "authentication",
    path: "authentication",
    label: "Authentication",
    // description: "Google OAuth for organization sign-in.",
    description: "Google OAuth for entity sign-in.",
    breadcrumb: "Authentication",
    Icon: IconAuthentication,
  },
  {
    id: "organizations",
    path: "organizations",
    // label: "Organizations",
    label: "Entities",
    // description: "Manage tenants on this instance.",
    description: "Manage entities on this organization.",
    // breadcrumb: "Organizations",
    breadcrumb: "Entities",
    Icon: IconOrganizations,
  },
  {
    id: "holidays",
    path: "holidays",
    label: "Holiday Calendars",
    description: "Configure holiday calendars at organization & country level.",
    breadcrumb: "Holiday Calendars",
    Icon: IconCalendar,
  },
];

export const adminNavById = Object.fromEntries(adminNav.map((item) => [item.id, item])) as Record<
  AdminSectionId,
  AdminNavItem
>;
