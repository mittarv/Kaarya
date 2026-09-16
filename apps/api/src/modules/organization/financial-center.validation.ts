import { z } from "zod";
import { normalizeLabel, normalizeNameKey } from "../../lib/names.js";

export const FINANCIAL_CENTER_MESSAGES = {
  notFound: "Configuration not found.",
  nameRequired: "Name is required.",
  codeRequired: "Code is required.",
  invalidDetails: "Please check the highlighted fields.",
  duplicateCode: "This code is already in use.",
  duplicateName: "This name is already in use.",
  ownerInvalid: "Select a valid employee as owner.",
  statusInvalid: "Status must be Active or Inactive.",
  assignedEmployees:
    "This center is currently assigned to employees. Reassign them before deactivating.",
} as const;

const statusSchema = z.enum(["active", "inactive"]);

export const financialCenterBodySchema = z.object({
  name: z.string().trim().min(1, FINANCIAL_CENTER_MESSAGES.nameRequired).max(191),
  code: z.string().trim().min(1, FINANCIAL_CENTER_MESSAGES.codeRequired).max(64),
  ownerMembershipId: z.string().trim().optional().nullable(),
  budgetAmount: z.number().int().min(0).optional().nullable(),
  status: statusSchema.optional(),
});

export const normalizeCenterLabel = (value: string) => normalizeLabel(value);

export const centerKeys = (name: string, code: string) => ({
  nameKey: normalizeNameKey(normalizeCenterLabel(name)),
  codeKey: normalizeNameKey(code.trim()),
});
