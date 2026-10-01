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
    description: "Your organization at a glance.",
    Icon: IconOverview,
  },
  {
    id: "organizations",
    path: "organizations",
    label: "Entities",
    description:
      "Each entity is a legal company with its own payroll, calendars and administrators.",
    Icon: IconOrganizations,
  },
  {
    id: "branding",
    path: "branding",
    label: "Brand & appearance",
    description: "Name and colors shown in Organization admin and every entity workspace.",
    Icon: IconBranding,
  },
  {
    id: "departments",
    path: "departments",
    label: "Organization structure",
    description:
      "Define these once. Every entity can use them, and each entity can turn items off.",
    Icon: IconDepartments,
  },
  {
    id: "calendars",
    path: "calendars",
    label: "Holiday calendars",
    description:
      "One calendar per country and year. Attach calendars to entities from each entity's settings.",
    Icon: IconCalendars,
  },
  {
    id: "policies",
    path: "policies",
    label: "Policies",
    description: "Publish policies to entities and track who has acknowledged them.",
    Icon: IconPolicies,
  },
  {
    id: "authentication",
    path: "authentication",
    label: "Google Sign-in",
    description: "Control how people sign in to Organization admin and every entity workspace.",
    Icon: IconAuthentication,
  },
  {
    id: "email",
    path: "email",
    label: "Emails & notifications",
    description: "Set up the email server and choose which messages are sent.",
    Icon: IconEmail,
  },
  {
    id: "uam",
    path: "uam",
    label: "Access & permissions",
    description: "Choose what each organization admin can see and change.",
    Icon: IconUam,
  },
];

export const adminNavGroups: Array<{ label: string; ids: AdminSectionId[] }> = [
  { label: "Organization", ids: ["overview", "organizations", "branding"] },
  { label: "Workforce setup", ids: ["departments", "calendars", "policies"] },
  { label: "Security and access", ids: ["authentication", "email", "uam"] },
];

export const adminNavById = Object.fromEntries(adminNav.map((item) => [item.id, item])) as Record<
  AdminSectionId,
  AdminNavItem
>;
