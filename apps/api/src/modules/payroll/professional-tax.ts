import { z } from "zod";
import { IN_STATES } from "../../lib/countries.js";
import type { Prisma } from "../../lib/prisma.js";
import { slabsAscend, systemComponentId } from "./salary-tds.js";
import { taxYearPayslips } from "./tax-year-payslips.js";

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
  /** The state these slabs are for. The yearly limit is counted for each state separately. */
  state: z
    .string()
    .refine((code) => IN_STATES.some((row) => row.code === code), "Choose a state from the list.")
    .nullable()
    .optional(),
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

export const professionalTaxStateFor = (stored: unknown) =>
  professionalTaxSchema.safeParse(stored).data?.state ?? null;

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

/**
 * Professional Tax on finalized payslips of the tax year before `before`, under any name, per
 * person. Tax taken in an earlier entity counts only when both entities have the same state
 * saved. `stateUnknown` holds people whose earlier tax was left out because a state is missing.
 * shortcut: uses the state saved now, store it on each payslip if an entity changes state mid-year.
 */
export const loadProfessionalTaxWithheld = async (
  db: Pick<
    Prisma.TransactionClient,
    "payslipItem" | "membership" | "employeeMove" | "salaryComponent"
  >,
  input: { entityId: string; membershipIds: string[]; taxYear: number; before: Date },
) => {
  const { where, ownerOf } = await taxYearPayslips(db, input);
  const items = await db.payslipItem.findMany({
    where: { section: "deduction", payslip: where },
    select: {
      componentId: true,
      label: true,
      amount: true,
      payslip: { select: { entityId: true, membershipId: true } },
    },
  });
  const taxItems = items.filter(
    (item) =>
      item.componentId === professionalTaxId(item.payslip.entityId) ||
      isProfessionalTaxLabel(item.label),
  );
  const entityIds = new Set(taxItems.map((item) => item.payslip.entityId));
  const states = new Map<string, string | null>();
  if ([...entityIds].some((id) => id !== input.entityId)) {
    const components = await db.salaryComponent.findMany({
      where: { id: { in: [...entityIds.add(input.entityId)].map(professionalTaxId) } },
      select: { entityId: true, tdsSettings: true },
    });
    for (const row of components)
      states.set(row.entityId, professionalTaxStateFor(row.tdsSettings));
  }
  const withheld = new Map<string, number>();
  const stateUnknown = new Set<string>();
  for (const item of taxItems) {
    const membershipId = ownerOf(item.payslip.membershipId);
    if (item.payslip.entityId !== input.entityId) {
      const [there, here] = [states.get(item.payslip.entityId), states.get(input.entityId)];
      if (!there || !here) stateUnknown.add(membershipId);
      if (!there || there !== here) continue;
    }
    withheld.set(membershipId, (withheld.get(membershipId) ?? 0) + Number(item.amount));
  }
  return { withheld, stateUnknown };
};
