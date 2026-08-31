import { EMPLOYEE_LOCKED_MODULE_IDS, getModuleCatalog } from "../modules/registry.js";

export type OrgModuleRow = {
  moduleId: string;
  enabled: boolean;
  employeeAccess: boolean;
};

export type ResolvedTool = {
  id: string;
  name: string;
  description: string;
  locked: boolean;
  orgDefault: boolean;
  allowed: boolean;
  inherited: boolean;
  source: "admin" | "override" | "department" | "organization";
};

/**
 * Resolve product-tool access for a person.
 * Priority: org admin → per-person override → department defaults → org employee defaults.
 */
export const resolveMemberTools = (input: {
  roleSlug: string;
  orgModules: OrgModuleRow[];
  membershipOverrides?: Array<{ moduleId: string; allowed: boolean }>;
  departmentTools?: Array<{ moduleId: string; allowed: boolean }> | null;
}): ResolvedTool[] => {
  const enabled = new Map(input.orgModules.map((row) => [row.moduleId, row]));
  const overrides = new Map(
    (input.membershipOverrides || []).map((row) => [row.moduleId, row.allowed]),
  );
  const department = new Map(
    (input.departmentTools || []).map((row) => [row.moduleId, row.allowed]),
  );
  const isAdmin = input.roleSlug === "org_admin";
  const hasDepartmentDefaults = department.size > 0;

  return getModuleCatalog()
    .filter((module) => enabled.get(module.id)?.enabled)
    .map((module) => {
      const locked = EMPLOYEE_LOCKED_MODULE_IDS.has(module.id);
      const orgDefault = enabled.get(module.id)?.employeeAccess ?? module.employeeDefault;
      if (isAdmin) {
        return {
          id: module.id,
          name: module.name,
          description: module.description,
          locked,
          orgDefault,
          allowed: true,
          inherited: true,
          source: "admin" as const,
        };
      }
      if (overrides.has(module.id)) {
        return {
          id: module.id,
          name: module.name,
          description: module.description,
          locked,
          orgDefault,
          allowed: locked ? false : Boolean(overrides.get(module.id)),
          inherited: false,
          source: "override" as const,
        };
      }
      if (hasDepartmentDefaults) {
        const allowed = locked ? false : Boolean(department.get(module.id));
        return {
          id: module.id,
          name: module.name,
          description: module.description,
          locked,
          orgDefault,
          allowed,
          inherited: true,
          source: "department" as const,
        };
      }
      return {
        id: module.id,
        name: module.name,
        description: module.description,
        locked,
        orgDefault,
        allowed: locked ? false : orgDefault,
        inherited: true,
        source: "organization" as const,
      };
    });
};
