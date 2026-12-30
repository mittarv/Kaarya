import {
  ACCESS_FEATURES,
  ACCESS_MODULES,
  DEFAULT_ACCESS_SCOPE,
  LOCKED_FEATURE_IDS,
  LOCKED_MODULE_IDS,
  LOCKED_PERMISSION_IDS,
  accessFeature,
  accessModule,
  accessPermission,
  defaultScopeForPermission,
  isAccessScope,
  uniqueIds,
  type AccessScope,
} from "../../lib/access-catalog.js";
import { knownPermission, type Permission } from "../../lib/permissions.js";

export const ACCESS_MESSAGES = {
  moduleInvalid: "One or more selected modules are invalid.",
  featureInvalid: "One or more selected features are invalid.",
  permissionInvalid: "One or more selected permissions are invalid.",
  featureModule: "Each feature must belong to a selected module.",
  permissionFeature: "Each permission must belong to a selected feature.",
  mySpaceRequired: "My Space cannot be removed.",
  moduleFeatureRequired: "Select at least one feature for each selected module.",
  featurePermissionRequired: "Select at least one permission for each selected feature.",
  scopeInvalid: "One or more selected permission scopes are invalid.",
  auditScopeLocked: "Audit permissions are always organization-wide.",
  orgAdminRoles: "Admin must keep permission to manage access settings.",
  lockout:
    "This action cannot be completed because at least one authorized administrator must remain available to manage organization access.",
  notFound: "Access role not found.",
  fieldsInvalid: "Please correct the highlighted fields.",
  saveFailed: "Unable to update access configuration. Please try again.",
  noPermission: "You don't have permission to modify access settings.",
  catalogEmpty: "No modules are available for configuration.",
} as const;

export type AccessConfigInput = {
  modules?: unknown;
  features?: unknown;
  permissions?: unknown;
};

export type AccessGrant = {
  permission: Permission;
  scope: AccessScope;
};

export type ValidatedAccessConfig = {
  modules: string[];
  features: string[];
  permissions: Permission[];
  grants: AccessGrant[];
};

const asList = (value: unknown) => (Array.isArray(value) ? value : []);

const asId = (value: unknown) => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

const parseGrant = (
  value: unknown,
): { permission: string | null; scope: AccessScope | null; scopeInvalid: boolean } => {
  if (typeof value === "string") {
    const permission = asId(value);
    return {
      permission,
      scope: permission ? defaultScopeForPermission(permission) : null,
      scopeInvalid: false,
    };
  }
  if (!value || typeof value !== "object") {
    return { permission: null, scope: null, scopeInvalid: false };
  }
  const row = value as { id?: unknown; permission?: unknown; scope?: unknown };
  const permission = asId(row.id) || asId(row.permission);
  if (row.scope === undefined || row.scope === null || row.scope === "") {
    return {
      permission,
      scope: permission ? defaultScopeForPermission(permission) : null,
      scopeInvalid: false,
    };
  }
  if (typeof row.scope !== "string" || !isAccessScope(row.scope)) {
    return { permission, scope: null, scopeInvalid: true };
  }
  return { permission, scope: row.scope, scopeInvalid: false };
};

export const validateAccessConfig = (
  input: AccessConfigInput,
  options?: { requireRolesManage?: boolean },
): { values: ValidatedAccessConfig | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};

  const modules = uniqueIds([
    ...LOCKED_MODULE_IDS,
    ...asList(input.modules)
      .map(asId)
      .filter((id): id is string => Boolean(id)),
  ]);
  const features = uniqueIds([
    ...LOCKED_FEATURE_IDS,
    ...asList(input.features)
      .map(asId)
      .filter((id): id is string => Boolean(id)),
  ]);

  const grants: AccessGrant[] = [];
  const seen = new Set<string>();
  let scopeInvalid = false;
  for (const raw of [
    ...LOCKED_PERMISSION_IDS.map((id) => ({ id, scope: defaultScopeForPermission(id) })),
    ...asList(input.permissions),
  ]) {
    const parsed = parseGrant(raw);
    if (parsed.scopeInvalid) {
      scopeInvalid = true;
      continue;
    }
    if (!parsed.permission || seen.has(parsed.permission)) {
      continue;
    }
    seen.add(parsed.permission);
    if (!knownPermission(parsed.permission)) {
      continue;
    }
    grants.push({
      permission: parsed.permission,
      scope: parsed.scope || DEFAULT_ACCESS_SCOPE,
    });
  }

  if (modules.some((id) => !accessModule(id))) {
    fields.modules = ACCESS_MESSAGES.moduleInvalid;
  }
  if (features.some((id) => !accessFeature(id))) {
    fields.features = ACCESS_MESSAGES.featureInvalid;
  }
  if (
    grants.some((row) => !accessPermission(row.permission)) ||
    asList(input.permissions).some((raw) => {
      const parsed = parseGrant(raw);
      return parsed.permission && !knownPermission(parsed.permission);
    })
  ) {
    fields.permissions = ACCESS_MESSAGES.permissionInvalid;
  }
  if (scopeInvalid) {
    fields.permissions = ACCESS_MESSAGES.scopeInvalid;
  }
  if (grants.some((row) => row.permission.startsWith("audit.") && row.scope !== "ORGANIZATION")) {
    fields.permissions = ACCESS_MESSAGES.auditScopeLocked;
  }

  // People Create (invite / onboard) needs View so the directory and onboard UI can load.
  if (
    grants.some((row) =>
      ["people.invite", "people.bulk_onboard", "people.move", "people.change_type"].includes(
        row.permission,
      ),
    ) &&
    !grants.some((row) => row.permission === "people.read")
  ) {
    grants.push({
      permission: "people.read" as Permission,
      scope: defaultScopeForPermission("people.read"),
    });
  }

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  for (const featureId of features) {
    const feature = accessFeature(featureId);
    if (feature && !modules.includes(feature.moduleId)) {
      fields.features = ACCESS_MESSAGES.featureModule;
      break;
    }
  }

  const selectedFeatures = new Set(features);
  for (const grant of grants) {
    const permission = accessPermission(grant.permission);
    if (permission && !selectedFeatures.has(permission.featureId)) {
      fields.permissions = ACCESS_MESSAGES.permissionFeature;
      break;
    }
  }

  if (!LOCKED_MODULE_IDS.every((id) => modules.includes(id))) {
    fields.modules = ACCESS_MESSAGES.mySpaceRequired;
  }
  if (!LOCKED_FEATURE_IDS.every((id) => features.includes(id))) {
    fields.features = ACCESS_MESSAGES.mySpaceRequired;
  }
  if (!LOCKED_PERMISSION_IDS.every((id) => grants.some((row) => row.permission === id))) {
    fields.permissions = ACCESS_MESSAGES.mySpaceRequired;
  }

  for (const moduleId of modules) {
    if (LOCKED_MODULE_IDS.includes(moduleId)) {
      continue;
    }
    const hasFeature = features.some(
      (featureId) => accessFeature(featureId)?.moduleId === moduleId,
    );
    if (!hasFeature) {
      fields.features = ACCESS_MESSAGES.moduleFeatureRequired;
      break;
    }
  }

  for (const featureId of features) {
    if (LOCKED_FEATURE_IDS.includes(featureId)) {
      continue;
    }
    const hasPermission = grants.some(
      (row) => accessPermission(row.permission)?.featureId === featureId,
    );
    if (!hasPermission) {
      fields.permissions = ACCESS_MESSAGES.featurePermissionRequired;
      break;
    }
  }

  if (options?.requireRolesManage && !grants.some((row) => row.permission === "roles.manage")) {
    fields.permissions = ACCESS_MESSAGES.orgAdminRoles;
  }

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  return {
    values: {
      modules: modules.filter((id) => ACCESS_MODULES.some((row) => row.id === id)),
      features: features.filter((id) => ACCESS_FEATURES.some((row) => row.id === id)),
      permissions: grants.map((row) => row.permission),
      grants,
    },
    fields: {},
  };
};
