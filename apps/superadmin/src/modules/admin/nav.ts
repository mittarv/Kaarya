import type { ComponentType, SVGProps } from "react";
import {
  IconAuthentication,
  IconBranding,
  IconCalendars,
  IconDepartments,
  IconEmail,
  IconOrganizations,
  IconOverview,
  IconPolicies,
  IconUam,
} from "./icons";

export type AdminSectionId =
  | "overview"
  | "email"
  | "authentication"
  | "branding"
  | "organizations"
  | "calendars"
  | "policies"
  | "departments"
  | "uam";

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
    label: "Emails & Notifications",
    description: "Configure organization SMTP settings.",
    Icon: IconEmail,
  },
  {
    id: "authentication",
    path: "authentication",
    label: "Google Sign-in",
    description: "Google OAuth for organization admin and entity sign-in.",
    Icon: IconAuthentication,
  },
  {
    id: "branding",
    path: "branding",
    label: "Brand & Appearance",
    description: "Platform palette for superadmin and all entity workspaces.",
    Icon: IconBranding,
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
    label: "Holiday Calendars",
    description: "Holiday calendars by country and year.",
    Icon: IconCalendars,
  },
  {
    id: "policies",
    path: "policies",
    label: "Policies",
    description: "Configure and manage policies across all entities.",
    Icon: IconPolicies,
  },
  {
    id: "departments",
    path: "departments",
    label: "Entity structure",
    description:
      "Organization catalog for every entity: departments, job titles, levels, employee types, and centers.",
    Icon: IconDepartments,
  },
  {
    id: "uam",
    path: "uam",
    label: "Access & Permissions",
    description: "Invite organization admins and manage panel access.",
    Icon: IconUam,
  },
];

export const adminNavById = Object.fromEntries(adminNav.map((item) => [item.id, item])) as Record<
  AdminSectionId,
  AdminNavItem
>;
