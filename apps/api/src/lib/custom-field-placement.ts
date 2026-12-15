import type { EmployeeCustomFieldDefinition } from "../generated/prisma/client.js";
import { prisma } from "./prisma.js";

/** Where a custom field renders. Each value is a sub-group of one profile tab. */
export const CUSTOM_FIELD_SECTIONS = [
  "personal_basic",
  "personal_address",
  "personal_permanent",
  "personal_emergency",
  "identity",
  "bank_account",
  "statutory",
  "job",
] as const;
export type CustomFieldSection = (typeof CUSTOM_FIELD_SECTIONS)[number];

export const CUSTOM_FIELD_TYPES = ["text", "number", "date", "dropdown", "yes_no"] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/** Self-service PATCH /me/profile section → custom field placements it may write. */
const SELF_SECTION_PLACEMENTS: Record<string, readonly CustomFieldSection[]> = {
  personal: ["personal_basic", "personal_address", "personal_permanent", "personal_emergency"],
  identity: ["identity"],
  bank: ["bank_account", "statutory"],
  statutory: ["statutory"],
};

export const placementsForSelfSection = (section: string) => SELF_SECTION_PLACEMENTS[section] ?? [];

export const definitionOptions = (definition: Pick<EmployeeCustomFieldDefinition, "options">) =>
  Array.isArray(definition.options)
    ? definition.options.filter((row): row is string => typeof row === "string")
    : [];

/** Normalises one submitted value for its definition; returns an error message when invalid. */
export const normalizeCustomValue = (
  definition: Pick<EmployeeCustomFieldDefinition, "fieldType" | "options" | "label">,
  raw: string,
): { value: string } | { error: string } => {
  const value = raw.trim();
  if (!value) return { value: "" };
  switch (definition.fieldType) {
    case "number":
      return /^-?\d+(\.\d+)?$/.test(value)
        ? { value }
        : { error: `${definition.label} must be a number.` };
    case "date":
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
        ? { value }
        : { error: `${definition.label} must be a valid date.` };
    case "dropdown":
      return definitionOptions(definition).includes(value)
        ? { value }
        : { error: `Choose a listed option for ${definition.label}.` };
    case "yes_no":
      return value === "yes" || value === "no"
        ? { value }
        : { error: `${definition.label} must be Yes or No.` };
    default:
      return { value };
  }
};

/** Definition fields any signed-in employee may see; never includes values. */
export const serializeCustomFieldLayout = (definition: EmployeeCustomFieldDefinition) => ({
  fieldKey: definition.fieldKey,
  label: definition.label,
  section: definition.section,
  fieldType: definition.fieldType,
  options: definitionOptions(definition),
  employeeEditable: definition.employeeEditable,
  requiresApproval: definition.requiresApproval,
});

/** Placed custom fields for one organization, in creation order. */
export const loadCustomFieldLayout = async (organizationId: string) => {
  const rows = await prisma.employeeCustomFieldDefinition.findMany({
    where: { organizationId, section: { not: null } },
    orderBy: { createdAt: "asc" },
  });
  return rows.map(serializeCustomFieldLayout);
};
