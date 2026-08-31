type OrganizationRecord = {
  googleClientSecret?: string | null;
} & Record<string, unknown>;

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
}) => ({
  id: user.id,
  email: user.email,
  firstName: user.firstName,
  lastName: user.lastName,
  phone: user.phone,
  avatarUrl: user.avatarUrl ?? null,
  emailVerified: Boolean(user.emailVerified),
  isPlatformSuperadmin: user.isPlatformSuperadmin,
  colorScheme: user.colorScheme,
  memberships: user.memberships.map((membership) => {
    const { googleClientSecret: _secret, ...safe } = membership.organization;
    return { roleSlug: membership.roleSlug, organization: safe };
  }),
});
