import type { ComponentType, SVGProps } from "react";
import { IconAuthentication, IconEmail, IconGeneral, IconOrganizations } from "./icons";

export type AdminSectionId = "general" | "email" | "authentication" | "organizations";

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
    id: "general",
    path: "overview",
    label: "Overview",
    description: "Instance overview and key details.",
    breadcrumb: "Overview",
    Icon: IconGeneral,
  },
  {
    id: "email",
    path: "email",
    label: "Email",
    description: "Configure instance SMTP controls.",
    breadcrumb: "Email",
    Icon: IconEmail,
  },
  {
    id: "authentication",
    path: "authentication",
    label: "Authentication",
    description: "Google OAuth for organization sign-in.",
    breadcrumb: "Authentication",
    Icon: IconAuthentication,
  },
  {
    id: "organizations",
    path: "organizations",
    label: "Organizations",
    description: "Manage tenants on this instance.",
    breadcrumb: "Organizations",
    Icon: IconOrganizations,
  },
];

export const adminNavById = Object.fromEntries(adminNav.map((item) => [item.id, item])) as Record<
  AdminSectionId,
  AdminNavItem
>;
