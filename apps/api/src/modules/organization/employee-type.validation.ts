import { z } from "zod";

export const EMPLOYEE_TYPE_MESSAGES = {
  nameRequired: "Name is required.",
  nameTooLong: "Name must be at most 100 characters.",
  codeTooLong: "Code must be at most 32 characters.",
  descriptionTooLong: "Description must be at most 500 characters.",
  duplicate: "An employee type with this name already exists.",
  notFound: "Employee type not found.",
  inUse: "Cannot delete this employee type because active employees are assigned to it.",
  invalidDetails: "Invalid employee type details.",
  created: "Employee type created.",
  updated: "Employee type updated.",
  deleted: "Employee type removed.",
} as const;

export const employeeTypeSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, EMPLOYEE_TYPE_MESSAGES.nameRequired)
    .max(100, EMPLOYEE_TYPE_MESSAGES.nameTooLong),
  code: z.string().trim().max(32, EMPLOYEE_TYPE_MESSAGES.codeTooLong).optional().nullable(),
  description: z
    .string()
    .trim()
    .max(500, EMPLOYEE_TYPE_MESSAGES.descriptionTooLong)
    .optional()
    .nullable(),
  isDefault: z.boolean().optional(),
});
