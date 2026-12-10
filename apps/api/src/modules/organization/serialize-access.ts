import {
  expandAccessFromPermissions,
  serializeAccessCatalog,
  trimAccessConfigToCatalog,
  type AccessScope,
  type NavigationItem,
} from "../../lib/access-catalog.js";

type RoleRecord = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  updatedAt: Date;
};

type GrantRecord = {
  permission: string;
  scope: string;
};

export const serializeAccessRole = (role: RoleRecord, protectedSlug: string) => ({
  id: role.id,
  slug: role.slug,
  name: role.name,
  description: role.description,
  isSystem: role.isSystem,
  protected: role.slug === protectedSlug,
  updatedAt: role.updatedAt.toISOString(),
});

export const serializeAccessConfig = (
  grants: GrantRecord[],
  extras?: { modules?: string[]; features?: string[] },
  enabledProductModuleIds?: string[],
) => {
  const expanded = expandAccessFromPermissions(
    grants.map((row) => row.permission),
    grants.map((row) => ({ permission: row.permission, scope: row.scope })),
  );
  const config = {
    modules: extras?.modules?.length ? extras.modules : expanded.modules,
    features: extras?.features?.length ? extras.features : expanded.features,
    permissions: expanded.permissions,
    grants: expanded.grants.map((row) => ({
      permission: row.permission,
      scope: row.scope as AccessScope,
    })),
  };
  if (!enabledProductModuleIds) {
    return config;
  }
  return trimAccessConfigToCatalog(config, enabledProductModuleIds);
};

export const accessSnapshot = (config: ReturnType<typeof serializeAccessConfig>) => ({
  modules: [...config.modules].toSorted(),
  features: [...config.features].toSorted(),
  permissions: [...config.permissions].toSorted(),
  grants: [...config.grants]
    .map((row) => ({ permission: row.permission, scope: row.scope }))
    .toSorted((a, b) => a.permission.localeCompare(b.permission)),
});

export const serializeMeAccess = (input: {
  role: { id: string; slug: string; name: string };
  grants: GrantRecord[];
  enabledProductModuleIds: string[];
  navigation: NavigationItem[];
}) => {
  const config = serializeAccessConfig(input.grants, undefined, input.enabledProductModuleIds);
  return {
    role: input.role.slug,
    roleDetail: input.role,
    ...config,
    catalog: serializeAccessCatalog(input.enabledProductModuleIds),
    navigation: input.navigation,
  };
};
