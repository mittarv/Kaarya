import { prisma } from "../../lib/prisma.js";
import { normalizeCenterLabel, normalizeCodeKey } from "./centers.shared.js";

export const COST_CENTER_MESSAGES = {
  nameRequired: "Cost center name is required.",
  codeRequired: "Cost center code is required.",
  duplicateName: "A cost center with this name already exists.",
  duplicateCode: "A cost center with this code already exists.",
  ownerInvalid: "Please select a valid employee as the owner.",
  statusInvalid: "Select Active or Inactive.",
  notFound: "Cost center not found.",
  fieldsInvalid: "Please correct the highlighted fields.",
  serverError: "Something went wrong. Please try again.",
  assignedEmployees:
    "This cost center is currently assigned to employees. Reassign the employees before deactivating it.",
} as const;

export type CostCenterInput = {
  name?: unknown;
  code?: unknown;
  ownerMembershipId?: unknown;
  ownerEmployeeId?: unknown;
  budgetAmount?: unknown;
  status?: unknown;
};

export type ValidatedCostCenter = {
  name: string;
  nameKey: string;
  code: string;
  codeKey: string;
  ownerMembershipId: string | null;
  budgetAmount: string | null;
  status: "active" | "inactive";
};

export type ValidatedCostCenterPatch = Partial<ValidatedCostCenter> & {
  ownerMembershipId?: string | null;
  budgetAmount?: string | null;
};

const blank = (value: unknown) => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = normalizeCenterLabel(value);
  return trimmed.length ? trimmed : null;
};

const optionalId = (value: unknown) => {
  if (value === null) {
    return null;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

const optionalBudget = (value: unknown) => {
  if (value === null) {
    return null;
  }
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed.slice(0, 32) : null;
};

export const validateCostCenterCreate = (
  input: CostCenterInput,
): { values: ValidatedCostCenter | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};
  const name = blank(input.name);
  const code = blank(input.code);

  if (!name) {
    fields.name = COST_CENTER_MESSAGES.nameRequired;
  } else if (name.length > 191) {
    fields.name = COST_CENTER_MESSAGES.nameRequired;
  }

  if (!code) {
    fields.code = COST_CENTER_MESSAGES.codeRequired;
  } else if (code.length > 64) {
    fields.code = COST_CENTER_MESSAGES.codeRequired;
  }

  const ownerMembershipId =
    optionalId(input.ownerMembershipId) ?? optionalId(input.ownerEmployeeId) ?? null;

  let status: "active" | "inactive" = "active";
  if (input.status !== undefined && input.status !== null && String(input.status).trim() !== "") {
    const raw = String(input.status).trim().toLowerCase();
    if (raw !== "active" && raw !== "inactive") {
      fields.status = COST_CENTER_MESSAGES.statusInvalid;
    } else {
      status = raw;
    }
  }

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  return {
    values: {
      name: name!,
      nameKey: normalizeCodeKey(name!),
      code: code!,
      codeKey: normalizeCodeKey(code!),
      ownerMembershipId,
      budgetAmount: optionalBudget(input.budgetAmount) ?? null,
      status,
    },
    fields: {},
  };
};

export const validateCostCenterPatch = (
  input: CostCenterInput,
): { values: ValidatedCostCenterPatch | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};
  const values: ValidatedCostCenterPatch = {};

  if (input.name !== undefined) {
    const name = blank(input.name);
    if (!name) {
      fields.name = COST_CENTER_MESSAGES.nameRequired;
    } else if (name.length > 191) {
      fields.name = COST_CENTER_MESSAGES.nameRequired;
    } else {
      values.name = name;
      values.nameKey = normalizeCodeKey(name);
    }
  }

  if (input.code !== undefined) {
    const code = blank(input.code);
    if (!code) {
      fields.code = COST_CENTER_MESSAGES.codeRequired;
    } else if (code.length > 64) {
      fields.code = COST_CENTER_MESSAGES.codeRequired;
    } else {
      values.code = code;
      values.codeKey = normalizeCodeKey(code);
    }
  }

  if (input.ownerMembershipId !== undefined || input.ownerEmployeeId !== undefined) {
    values.ownerMembershipId =
      optionalId(input.ownerMembershipId) ?? optionalId(input.ownerEmployeeId) ?? null;
  }

  if (input.budgetAmount !== undefined) {
    values.budgetAmount = optionalBudget(input.budgetAmount) ?? null;
  }

  if (input.status !== undefined && input.status !== null && String(input.status).trim() !== "") {
    const raw = String(input.status).trim().toLowerCase();
    if (raw !== "active" && raw !== "inactive") {
      fields.status = COST_CENTER_MESSAGES.statusInvalid;
    } else {
      values.status = raw;
    }
  }

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  if (!Object.keys(values).length) {
    return { values: null, fields: { _form: COST_CENTER_MESSAGES.fieldsInvalid } };
  }

  return { values, fields };
};

export const codeKeyTaken = async (organizationId: string, codeKey: string, excludeId?: string) => {
  const existing = await prisma.costCenter.findFirst({
    where: {
      organizationId,
      codeKey,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
};

export const nameKeyTaken = async (organizationId: string, nameKey: string, excludeId?: string) => {
  const existing = await prisma.costCenter.findFirst({
    where: {
      organizationId,
      nameKey,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
};
