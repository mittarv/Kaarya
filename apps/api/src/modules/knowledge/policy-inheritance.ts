/** Entity handbook policy inheritance (Organization template → entity copy). */

export const POLICY_INHERITANCE = {
  /** Materialized from Organization; Superadmin updates still apply. */
  ORG_DEFAULT: "org_default",
  /** Entity customized away from Organization; Superadmin updates skip it. */
  ENTITY_OVERRIDE: "entity_override",
  /** Created on the entity; never overwritten by Organization. */
  ENTITY_LOCAL: "entity_local",
} as const;

export type PolicyInheritanceMode =
  (typeof POLICY_INHERITANCE)[keyof typeof POLICY_INHERITANCE];

export const isOrgDefaultMode = (mode: string | null | undefined) =>
  (mode ?? POLICY_INHERITANCE.ENTITY_LOCAL) === POLICY_INHERITANCE.ORG_DEFAULT;

export const isEntityScopedMode = (mode: string | null | undefined) => {
  const value = mode ?? POLICY_INHERITANCE.ENTITY_LOCAL;
  return (
    value === POLICY_INHERITANCE.ENTITY_LOCAL || value === POLICY_INHERITANCE.ENTITY_OVERRIDE
  );
};

export const scopeLabelFor = (mode: string | null | undefined) => {
  const value = mode ?? POLICY_INHERITANCE.ENTITY_LOCAL;
  if (value === POLICY_INHERITANCE.ORG_DEFAULT) return "Organization";
  if (value === POLICY_INHERITANCE.ENTITY_OVERRIDE) return "Entity override";
  return "Entity";
};
