import { normalizeLabel, normalizeNameKey } from "../../lib/names.js";

export const JOB_POSITION_MESSAGES = {
  nameRequired: "Job position name is required.",
  nameInvalid: "Please enter a valid job position name.",
  duplicate: "A job position with this name already exists in this department.",
  departmentRequired: "Please configure departments before creating job positions.",
  departmentInvalid: "The selected department is invalid or no longer available.",
  notFound: "Job position not found.",
  dependency:
    "This job position cannot be removed because it is currently associated with employees or other organizational records. Please reassign the associated records before removing this position.",
  fieldsInvalid: "Please correct the highlighted fields.",
  serverError: "Something went wrong. Please try again.",
} as const;

export type JobPositionInput = {
  name?: unknown;
  departmentId?: unknown;
};

export type ValidatedJobPosition = {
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

export const validateJobPosition = (
  input: JobPositionInput,
  options: { requireDepartment: boolean } = { requireDepartment: true },
): { values: ValidatedJobPosition | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};
  const name = blank(input.name);
  if (!name) {
    fields.name = JOB_POSITION_MESSAGES.nameRequired;
  } else if (name.length > 191) {
    fields.name = JOB_POSITION_MESSAGES.nameInvalid;
  }

  const departmentId = idValue(input.departmentId);
  if (options.requireDepartment && !departmentId) {
    fields.departmentId = JOB_POSITION_MESSAGES.departmentInvalid;
  }

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  return {
    values: {
      name: name!,
      nameKey: normalizeNameKey(name!),
      departmentId,
    },
    fields,
  };
};
