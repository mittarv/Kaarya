import {
  ALL_INSTANCE_PANELS,
  panelsForStaff,
  type InstancePanelId,
} from "../../lib/instance-panels.js";

type OrganizationRecord = {
  googleClientSecret?: string | null;
} & Record<string, unknown>;

type InstanceStaffRecord = {
  isOwner: boolean;
  panels: Array<{ panel: string }>;
};

export const serializeUser = (user: {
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
    roleSlug: string;
    organization: OrganizationRecord;
  }>;
  instanceStaff?: InstanceStaffRecord | null;
}) => {
  const staff = user.instanceStaff;
  const isInstanceOwner = Boolean(staff?.isOwner) || (user.isPlatformSuperadmin && !staff);
  const instancePanels: InstancePanelId[] = staff
    ? panelsForStaff(staff)
    : user.isPlatformSuperadmin
      ? [...ALL_INSTANCE_PANELS]
      : [];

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
    colorScheme: user.colorScheme,
    memberships: user.memberships.map((membership) => {
      const { googleClientSecret: _secret, ...safe } = membership.organization;
      return { roleSlug: membership.roleSlug, organization: safe };
    }),
  };
};
