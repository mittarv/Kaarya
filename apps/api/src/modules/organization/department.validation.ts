import { normalizeLabel, normalizeNameKey } from "../../lib/names.js";

export const DEPARTMENT_MESSAGES = {
  nameRequired: "Department name is required.",
  nameInvalid: "Please enter a valid department name.",
  duplicate: "A department with this name already exists.",
  headInvalid: "Please select a valid employee as the department Head/Manager.",
  companyInvalid: "Company/entity was not found in this organization.",
  notFound: "Department not found.",
  dependency:
    "This department cannot be removed because it is associated with employees or other organizational records. Please reassign or remove the associated records before deleting the department.",
  fieldsInvalid: "Please correct the highlighted fields.",
  serverError: "Something went wrong. Please try again.",
} as const;

export type DepartmentInput = {
  name?: unknown;
  companyId?: unknown;
  headEmployeeId?: unknown;
  headMembershipId?: unknown;
  tools?: unknown;
};

export type ValidatedDepartment = {
  name: string;
  nameKey: string;
  companyId: string | null;
  headEmployeeId: string | null;
  tools: string[];
};

const blank = (value: unknown) => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = normalizeLabel(value);
  return trimmed.length ? trimmed : null;
};

const idValue = (value: unknown) => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

export const validateDepartment = (
  input: DepartmentInput,
): { values: ValidatedDepartment | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};
  const name = blank(input.name);
  if (!name) {
    fields.name = DEPARTMENT_MESSAGES.nameRequired;
  } else if (name.length > 191) {
    fields.name = DEPARTMENT_MESSAGES.nameInvalid;
  }

  const headEmployeeId = idValue(input.headEmployeeId) || idValue(input.headMembershipId);
  const companyId = idValue(input.companyId);
  const tools = Array.isArray(input.tools)
    ? [
        ...new Set(
          input.tools
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      ]
    : [];

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  return {
    values: {
      name: name!,
      nameKey: normalizeNameKey(name!),
      companyId,
      headEmployeeId,
      tools,
    },
    fields,
  };
};
