import { jobRoleParentKey, normalizeLabel, normalizeNameKey } from "../../lib/names.js";

export const JOB_ROLE_MESSAGES = {
  nameRequired: "Job title is required.",
  nameInvalid: "Please enter a valid job title.",
  duplicate: "A job title with this name already exists in this department.",
  parentInvalid: "The selected department is invalid or no longer available.",
  departmentInactive: "That department is inactive, so it cannot take new job titles.",
  departmentRequired: "Job titles must belong to a department.",
  departmentsMissing: "Please configure departments before creating job titles.",
  notFound: "Job title not found.",
  dependency:
    "This job title cannot be removed because it is associated with employees or other organizational records.",
  deactivateDependency: "Reassign the employees holding this job title before marking it inactive.",
  fieldsInvalid: "Please correct the highlighted fields.",
  serverError: "Something went wrong. Please try again.",
} as const;

export type JobRoleInput = {
  name?: unknown;
  departmentId?: unknown;
};

export type ValidatedJobRole = {
  name: string;
  nameKey: string;
  departmentId: string | null;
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

export const validateJobRole = (
  input: JobRoleInput,
): { values: ValidatedJobRole | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};
  const name = blank(input.name);
  if (!name) {
    fields.name = JOB_ROLE_MESSAGES.nameRequired;
  } else if (name.length > 191) {
    fields.name = JOB_ROLE_MESSAGES.nameInvalid;
  }

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  return {
    values: {
      name: name!,
      nameKey: normalizeNameKey(name!),
      departmentId: idValue(input.departmentId),
    },
    fields,
  };
};

export const parentKeyForRole = (departmentId: string) => jobRoleParentKey(departmentId);
