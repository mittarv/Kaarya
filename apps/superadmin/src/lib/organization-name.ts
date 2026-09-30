const PLACEHOLDER_ORGANIZATION_NAME = "organization admin";

export const isPlaceholderOrganizationName = (name: string | null | undefined) => {
  const trimmed = name?.trim().toLowerCase() ?? "";
  return trimmed.length === 0 || trimmed === PLACEHOLDER_ORGANIZATION_NAME;
};

type NameGateUser = {
  isPlatformSuperadmin?: boolean;
  isInstanceOwner?: boolean;
  instancePanels?: string[];
  organizationName?: string | null;
};

/** Owner (or branding staff) must name the organization after Google sign-in. */
export const needsOrganizationName = (user: NameGateUser | null | undefined) => {
  if (!user?.isPlatformSuperadmin) return false;
  const canSetName =
    Boolean(user.isInstanceOwner) || Boolean(user.instancePanels?.includes("branding"));
  return canSetName && isPlaceholderOrganizationName(user.organizationName);
};
