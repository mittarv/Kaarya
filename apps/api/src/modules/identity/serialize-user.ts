import {
  ALL_INSTANCE_PANELS,
  panelsForStaff,
  type InstancePanelId,
} from "../../lib/instance-panels.js";
import { getInstanceColorScheme, getInstanceName } from "../../lib/instance-branding.js";

import { browserBrandLogoUrl } from "../../lib/storage/logo-keys.js";

type OrganizationRecord = {
  googleClientSecret?: string | null;
  colorScheme?: unknown;
} & Record<string, unknown>;

type InstanceStaffRecord = {
  isOwner: boolean;
  panels: Array<{ panel: string }>;
};

export const serializeUser = (
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    avatarUrl?: string | null;
    emailVerified?: boolean;
    isPlatformSuperadmin: boolean;
    colorScheme: unknown;
    memberships: Array<{
      id: string;
      roleSlug: string;
      isEmployed: boolean;
      organization: OrganizationRecord;
    }>;
    instanceStaff?: InstanceStaffRecord | null;
  },
  instanceColorScheme?: unknown,
  organizationName?: string,
) => {
  const staff = user.instanceStaff;
  const isInstanceOwner = Boolean(staff?.isOwner) || (user.isPlatformSuperadmin && !staff);
  const instancePanels: InstancePanelId[] = staff
    ? panelsForStaff(staff)
    : user.isPlatformSuperadmin
      ? [...ALL_INSTANCE_PANELS]
      : [];
  const colorScheme = instanceColorScheme ?? user.colorScheme;
  const instanceName = organizationName?.trim();

  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    phone: user.phone,
    avatarUrl: user.avatarUrl ?? null,
    emailVerified: Boolean(user.emailVerified),
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    isInstanceOwner,
    instancePanels,
    organizationName: instanceName || undefined,
    colorScheme,
    memberships: user.memberships.map((membership) => {
      const { googleClientSecret: _secret, ...safe } = membership.organization;
      return {
        membershipId: membership.id,
        roleSlug: membership.roleSlug,
        isEmployed: membership.isEmployed !== false,
        organization: {
          ...safe,
          ...(typeof safe.id === "string" && typeof safe.logoUrl === "string"
            ? { logoUrl: browserBrandLogoUrl(safe.id, safe.logoUrl) }
            : {}),
          colorScheme,
        },
      };
    }),
  };
};

export const serializeSessionUser = async (
  user: Parameters<typeof serializeUser>[0],
): Promise<ReturnType<typeof serializeUser>> => {
  const [colorScheme, organizationName] = await Promise.all([
    getInstanceColorScheme(),
    getInstanceName(),
  ]);
  return serializeUser(user, colorScheme, organizationName);
};
