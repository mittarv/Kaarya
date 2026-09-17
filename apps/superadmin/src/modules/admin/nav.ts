import type { ComponentType, SVGProps } from "react";
import {
  IconAuthentication,
  IconCalendars,
  IconDepartments,
  IconEmail,
  IconOrganizations,
  IconOverview,
} from "./icons";

export type AdminSectionId =
  "overview" | "email" | "authentication" | "calendars" | "departments" | "organizations";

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
    description: "Configure organization SMTP settings.",
    breadcrumb: "Email",
    Icon: IconEmail,
  },
  {
    id: "authentication",
    path: "authentication",
    label: "Authentication",
    description: "Google OAuth for entity sign-in.",
    breadcrumb: "Authentication",
    Icon: IconAuthentication,
  },
  {
    id: "calendars",
    path: "calendars",
    label: "Calendar settings",
    description: "Holiday calendars by country and year.",
    breadcrumb: "Calendar settings",
    Icon: IconCalendars,
  },
  {
    id: "departments",
    path: "departments",
    label: "Departments",
    description: "Departments for each entity.",
    breadcrumb: "Departments",
    Icon: IconDepartments,
  },
  {
    id: "organizations",
    path: "organizations",
    label: "Entities",
    description: "Manage entities on this organization.",
    breadcrumb: "Entities",
    Icon: IconOrganizations,
  },
];

export const adminNavById = Object.fromEntries(adminNav.map((item) => [item.id, item])) as Record<
  AdminSectionId,
  AdminNavItem
>;
