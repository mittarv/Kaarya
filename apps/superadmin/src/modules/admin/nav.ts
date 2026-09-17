import type { ComponentType, SVGProps } from "react";
import {
  IconAuthentication,
  IconCalendars,
  IconEmail,
  IconOrganizations,
  IconOverview,
  IconUam,
} from "./icons";

export type AdminSectionId =
  "overview" | "email" | "authentication" | "calendars" | "organizations" | "uam";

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
    label: "Google OAuth",
    description: "Google OAuth for organization admin and entity sign-in.",
    breadcrumb: "Google OAuth",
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
    id: "organizations",
    path: "organizations",
    label: "Entities",
    description: "Manage entities on this organization.",
    breadcrumb: "Entities",
    Icon: IconOrganizations,
  },
  {
    id: "uam",
    path: "uam",
    label: "UAM",
    description: "Add organization admins and choose which panels they can see.",
    breadcrumb: "UAM",
    Icon: IconUam,
  },
];

export const adminNavById = Object.fromEntries(adminNav.map((item) => [item.id, item])) as Record<
  AdminSectionId,
  AdminNavItem
>;
