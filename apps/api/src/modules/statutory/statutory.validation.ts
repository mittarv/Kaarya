import { z } from "zod";
import {
  FILING_FREQUENCIES,
  FILING_MESSAGES,
  LEGAL_ENTITY_MESSAGES,
  SCHEME_MESSAGES,
  SCHEME_TYPES,
} from "./statutory.constants.js";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const COUNTRY = /^[A-Za-z]{2}$/;
const CURRENCY = /^[A-Za-z]{3}$/;

export const calculationConfigSchema = z
  .object({
    employeeRate: z.number().min(0).max(100).nullable().optional(),
    employerRate: z.number().min(0).max(100).nullable().optional(),
    employeeFixed: z.number().min(0).nullable().optional(),
    employerFixed: z.number().min(0).nullable().optional(),
    wageCeiling: z.number().min(0).nullable().optional(),
    calculationBase: z.string().trim().max(120).nullable().optional(),
  })
  .strict();

export const eligibilityRuleSchema = z
  .object({
    minWage: z.number().min(0).nullable().optional(),
    maxWage: z.number().min(0).nullable().optional(),
    employmentTypes: z.array(z.string().trim().min(1).max(64)).max(20).nullable().optional(),
  })
  .strict();

export const createLegalEntitySchema = z.object({
  name: z.string().trim().min(2).max(191),
  country: z
    .string()
    .trim()
    .regex(COUNTRY, LEGAL_ENTITY_MESSAGES.countryRequired)
    .transform((value) => value.toUpperCase()),
  currency: z
    .string()
    .trim()
    .regex(CURRENCY, "Currency must be a 3-letter ISO code.")
    .transform((value) => value.toUpperCase()),
  status: z.enum(["active", "inactive"]).optional().default("active"),
});

export const patchLegalEntitySchema = createLegalEntitySchema.partial();

export const createSchemeSchema = z.object({
  legalEntityId: z.string().trim().min(1),
  name: z.string().trim().min(2).max(191),
  schemeType: z.enum(SCHEME_TYPES, { message: SCHEME_MESSAGES.invalidType }),
  calculationRule: calculationConfigSchema.nullable().optional(),
  eligibilityRule: eligibilityRuleSchema.nullable().optional(),
  status: z.enum(["active", "inactive"]).optional().default("active"),
  /** Optional first version created with the scheme. */
  version: z
    .object({
      versionLabel: z.string().trim().min(1).max(40).optional().default("1.0"),
      effectiveFrom: z.string().regex(ISO_DATE),
      effectiveTo: z.string().regex(ISO_DATE).nullable().optional(),
      calculationConfig: calculationConfigSchema,
    })
    .optional(),
});

export const patchSchemeSchema = z.object({
  name: z.string().trim().min(2).max(191).optional(),
  schemeType: z.enum(SCHEME_TYPES).optional(),
  calculationRule: calculationConfigSchema.nullable().optional(),
  eligibilityRule: eligibilityRuleSchema.nullable().optional(),
  status: z.enum(["active", "inactive"]).optional(),
});

export const createVersionSchema = z.object({
  versionLabel: z.string().trim().min(1).max(40),
  effectiveFrom: z.string().regex(ISO_DATE),
  effectiveTo: z.string().regex(ISO_DATE).nullable().optional(),
  calculationConfig: calculationConfigSchema,
});

const dueDaySchema = z
  .string()
  .trim()
  .refine((value) => {
    if (value.toLowerCase() === "last") return true;
    const day = Number.parseInt(value, 10);
    return Number.isFinite(day) && day >= 1 && day <= 28;
  }, FILING_MESSAGES.invalidDueDay);

export const createFilingRequirementSchema = z.object({
  schemeId: z.string().trim().min(1),
  frequency: z.enum(FILING_FREQUENCIES, { message: FILING_MESSAGES.invalidFrequency }),
  dueDay: dueDaySchema,
  status: z.enum(["active", "inactive"]).optional().default("active"),
  /** How many periods ahead to materialize (default 12 months / 4 quarters / 2 years). */
  generateAhead: z.number().int().min(1).max(36).optional(),
});

export const patchFilingRequirementSchema = z.object({
  frequency: z.enum(FILING_FREQUENCIES).optional(),
  dueDay: dueDaySchema.optional(),
  status: z.enum(["active", "inactive"]).optional(),
});

export const markFiledSchema = z.object({
  filedAt: z.string().datetime().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const assignLegalEntitySchema = z.object({
  legalEntityId: z.string().trim().min(1).nullable(),
  effectiveFrom: z.string().regex(ISO_DATE),
});

export const evaluatePayrollSchema = z.object({
  membershipId: z.string().trim().min(1),
  asOf: z.string().regex(ISO_DATE),
  wageBase: z.number().min(0),
  employmentType: z.string().trim().max(64).nullable().optional(),
});

export const toDateOnly = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
