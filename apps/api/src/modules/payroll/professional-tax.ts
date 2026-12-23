import { z } from "zod";
import type { Prisma } from "../../lib/prisma.js";
import { slabsAscend, systemComponentId } from "./salary-tds.js";

export const professionalTaxId = (organizationId: string) =>
  systemComponentId("professional-tax", organizationId);

/** Any deduction that is Professional Tax under another name, so it is never taken twice. */
export const isProfessionalTaxLabel = (label: string) =>
  /\bprofession(al)?\s*tax\b|^\s*p\.?t\.?\s*$/i.test(label);

/** The most any state may take from one person in a year: Article 276(2) of the Constitution. */
export const PROFESSIONAL_TAX_YEARLY_LIMIT = 2_500;

/** A month's gross earnings up to `upTo` pay `amount`. */
export const professionalTaxSchema = z.object({
  slabs: z
    .array(
      z.object({
        upTo: z.number().min(0).max(1e12).nullable(),
        amount: z.number().min(0).max(PROFESSIONAL_TAX_YEARLY_LIMIT),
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

/** `withheld` is what this tax year's earlier payslips already took. */
export const professionalTaxOn = (
  slabs: ProfessionalTaxSlabs,
  monthlyGross: number,
  withheld: number,
) => {
  const amount = slabs.find((slab) => slab.upTo === null || monthlyGross <= slab.upTo)?.amount ?? 0;
  const left = Math.max(0, Math.round((PROFESSIONAL_TAX_YEARLY_LIMIT - withheld) * 100) / 100);
  return Math.min(amount, left);
};

/** Professional Tax on finalized payslips of the tax year before `before`, under any name, per person. */
export const loadProfessionalTaxWithheld = async (
  db: Pick<Prisma.TransactionClient, "payslipItem">,
  input: { entityId: string; membershipIds: string[]; taxYear: number; before: Date },
) => {
  const items = await db.payslipItem.findMany({
    where: {
      section: "deduction",
      payslip: {
        entityId: input.entityId,
        membershipId: { in: input.membershipIds },
        currency: "INR",
        status: { in: ["finalized", "published"] },
        run: { periodStart: { gte: new Date(Date.UTC(input.taxYear, 3, 1)), lt: input.before } },
      },
    },
    select: {
      componentId: true,
      label: true,
      amount: true,
      payslip: { select: { membershipId: true } },
    },
  });
  const id = professionalTaxId(input.entityId);
  const byMember = new Map<string, number>();
  for (const item of items) {
    if (item.componentId !== id && !isProfessionalTaxLabel(item.label)) continue;
    const { membershipId } = item.payslip;
    byMember.set(membershipId, (byMember.get(membershipId) ?? 0) + Number(item.amount));
  }
  return byMember;
};
