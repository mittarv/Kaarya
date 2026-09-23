import { env } from "../config/env.js";

export const ORGANIZATION_SUPERADMIN_ACCESS_MODE = "organization_superadmin" as const;

export type SyntheticPlatformOrganization = {
  id: string;
  name: string;
  slug: string;
  subdomain: string;
  status: string;
  logoUrl: string | null;
  colorScheme: unknown;
};

export type SyntheticPlatformMembership = {
  membershipId: null;
  roleSlug: "org_admin";
  isEmployed: false;
  accessMode: typeof ORGANIZATION_SUPERADMIN_ACCESS_MODE;
  organization: SyntheticPlatformOrganization;
};

export const serializeSyntheticPlatformMembership = (
  organization: {
    id: string;
    name: string;
    slug: string;
    subdomain: string;
    status: string;
    logoUrl: string | null;
  },
  colorScheme?: unknown,
): SyntheticPlatformMembership => ({
  membershipId: null,
  roleSlug: "org_admin",
  isEmployed: false,
  accessMode: ORGANIZATION_SUPERADMIN_ACCESS_MODE,
  organization: {
    id: organization.id,
    name: organization.name,
    slug: organization.slug,
    subdomain: organization.subdomain,
    status: organization.status,
    logoUrl: organization.logoUrl,
    colorScheme: colorScheme ?? null,
  },
});

export const platformEnterUrl = (slug: string, enterToken: string) => {
  const base = env.WEB_APP_URL.replace(/\/$/, "");
  const url = new URL(`${base}/${slug}/overview`);
  url.searchParams.set("platform_enter", enterToken);
  return url.toString();
};
