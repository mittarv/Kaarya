import { z } from "zod";
import { slabsAscend, systemComponentId } from "./salary-tds.js";

export const professionalTaxId = (organizationId: string) =>
  systemComponentId("professional-tax", organizationId);

/** Any deduction that is Professional Tax under another name, so it is never taken twice. */
export const isProfessionalTaxLabel = (label: string) =>
  /\bprofession(al)?\s*tax\b|^\s*p\.?t\.?\s*$/i.test(label);

/** A month's gross earnings up to `upTo` pay `amount`. */
export const professionalTaxSchema = z.object({
  slabs: z
    .array(
      z.object({
        upTo: z.number().min(0).max(1e12).nullable(),
        // No state may take more than ₹2,500 in a year.
        amount: z.number().min(0).max(2_500),
      }),
    )
    .min(1)
    .max(12)
    .refine(
      slabsAscend,
      "Each slab must end above the one before it, and the last slab has no upper limit.",
    ),
});
export type ProfessionalTaxSlabs = z.infer<typeof professionalTaxSchema>["slabs"];

/**
 * Telangana and Andhra Pradesh.
 * shortcut: one set of slabs per organization, add one per state when staff work in others.
 */
export const DEFAULT_PROFESSIONAL_TAX_SLABS: ProfessionalTaxSlabs = [
  { upTo: 15_000, amount: 0 },
  { upTo: 20_000, amount: 150 },
  { upTo: null, amount: 200 },
];

export const professionalTaxSlabsFor = (stored: unknown): ProfessionalTaxSlabs =>
  professionalTaxSchema.safeParse(stored).data?.slabs ?? DEFAULT_PROFESSIONAL_TAX_SLABS;

export const professionalTaxOn = (slabs: ProfessionalTaxSlabs, monthlyGross: number) =>
  slabs.find((slab) => slab.upTo === null || monthlyGross <= slab.upTo)?.amount ?? 0;
