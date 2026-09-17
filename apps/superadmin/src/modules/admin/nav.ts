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
  "overview" | "email" | "authentication" | "organizations" | "calendars" | "uam";

export type AdminNavItem = {
  id: AdminSectionId;
  path: string;
  label: string;
  description: string;
  Icon: ComponentType<SVGProps<SVGSVGElement>>;
};

export const adminNav: AdminNavItem[] = [
  {
    id: "overview",
    path: "overview",
    label: "Overview",
    description: "Organization overview and key details.",
    Icon: IconOverview,
  },
  {
    id: "email",
    path: "email",
    label: "Email",
    description: "Configure organization SMTP settings.",
    Icon: IconEmail,
  },
  {
    id: "authentication",
    path: "authentication",
    label: "Google OAuth",
    description: "Google OAuth for organization admin and entity sign-in.",
    Icon: IconAuthentication,
  },
  {
    id: "organizations",
    path: "organizations",
    label: "Entities",
    description: "Manage entities on this organization.",
    Icon: IconOrganizations,
  },
  {
    id: "calendars",
    path: "calendars",
    label: "Calendar settings",
    description: "Holiday calendars by country and year.",
    Icon: IconCalendars,
  },
  {
    id: "uam",
    path: "uam",
    label: "UAM",
    description: "Add organization admins and choose which panels they can see.",
    Icon: IconUam,
  },
];

export const adminNavById = Object.fromEntries(adminNav.map((item) => [item.id, item])) as Record<
  AdminSectionId,
  AdminNavItem
>;
