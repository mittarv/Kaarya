import { jobRoleParentKey, normalizeLabel, normalizeNameKey } from "../../lib/names.js";

export const JOB_ROLE_MESSAGES = {
  nameRequired: "Job role name is required.",
  nameInvalid: "Please enter a valid job role name.",
  duplicate: "A job role with this name already exists under this parent.",
  parentInvalid: "The selected parent is invalid or no longer available.",
  positionRequired: "Job roles must be configured under a job position for this organization.",
  departmentRequired:
    "Job roles must be configured directly under a department for this organization.",
  departmentsMissing: "Please configure departments before creating job roles.",
  notFound: "Job role not found.",
  dependency:
    "This job role cannot be removed because it is associated with employees or other organizational records.",
  fieldsInvalid: "Please correct the highlighted fields.",
  serverError: "Something went wrong. Please try again.",
} as const;

export type JobRoleInput = {
  name?: unknown;
  departmentId?: unknown;
  jobPositionId?: unknown;
};

export type ValidatedJobRole = {
  name: string;
  nameKey: string;
  departmentId: string | null;
  jobPositionId: string | null;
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
      jobPositionId: idValue(input.jobPositionId),
    },
    fields,
  };
};

export const parentKeyForRole = (departmentId: string, jobPositionId: string | null) =>
  jobRoleParentKey(departmentId, jobPositionId);
