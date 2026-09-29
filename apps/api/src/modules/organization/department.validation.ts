import { normalizeLabel, normalizeNameKey } from "../../lib/names.js";

export const DEPARTMENT_MESSAGES = {
  nameRequired: "Department name is required.",
  nameInvalid: "Please enter a valid department name.",
  descriptionInvalid: "Department description cannot exceed 191 characters.",
  duplicate: "A department with this name already exists.",
  headInvalid: "Please select a valid employee as the department Head/Manager.",
  statusInvalid: "Select Active or Inactive.",
  notFound: "Department not found.",
  dependency:
    "This department cannot be removed while people or job titles are still linked to it. Reassign those records first.",
  fieldsInvalid: "Please correct the highlighted fields.",
  serverError: "Something went wrong. Please try again.",
} as const;

export type DepartmentInput = {
  name?: unknown;
  description?: unknown;
  headEmployeeId?: unknown;
  headMembershipId?: unknown;
  status?: unknown;
  tools?: unknown;
};

export type ValidatedDepartment = {
  name: string;
  nameKey: string;
  description?: string | null;
  headEmployeeId: string | null;
  status: "active" | "inactive";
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

  let status: "active" | "inactive" = "active";
  if (input.status !== undefined && input.status !== null && String(input.status).trim() !== "") {
    const raw = String(input.status).trim().toLowerCase();
    if (raw !== "active" && raw !== "inactive") {
      fields.status = DEPARTMENT_MESSAGES.statusInvalid;
    } else {
      status = raw;
    }
  }

  let description: string | null | undefined = undefined;
  if (input.description !== undefined) {
    if (input.description === null) {
      description = null;
    } else if (typeof input.description !== "string") {
      fields.description = DEPARTMENT_MESSAGES.descriptionInvalid;
    } else {
      const trimmed = normalizeLabel(input.description);
      if (trimmed.length > 191) {
        fields.description = DEPARTMENT_MESSAGES.descriptionInvalid;
      } else {
        description = trimmed.length ? trimmed : null;
      }
    }
  }

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  return {
    values: {
      name: name!,
      nameKey: normalizeNameKey(name!),
      description,
      headEmployeeId,
      status,
      tools,
    },
    fields,
  };
};
