import { loadEarlierEmployments } from "../../lib/employment-history.js";
import type { Prisma } from "../../lib/prisma.js";

type HistoryDb = Parameters<typeof loadEarlierEmployments>[0];

/**
 * Settled rupee payslips that count toward these people's tax year: the entity's own, and those
 * of the entities they moved here from. When both pay part of one month, the earlier entity's
 * payslip for that month counts too.
 */
export const taxYearPayslips = async (
  db: HistoryDb,
  input: { entityId: string; membershipIds: string[]; taxYear: number; before?: Date },
) => {
  const earlier = await loadEarlierEmployments(db, input.entityId, input.membershipIds);
  const from = new Date(Date.UTC(input.taxYear, 3, 1));
  const until = input.before ?? new Date(Date.UTC(input.taxYear + 1, 3, 1));
  const periodsOf = [...earlier].flatMap(([membershipId, periods]) =>
    periods.map((period) => ({ ...period, owner: membershipId })),
  );
  const own = {
    entityId: input.entityId,
    membershipId: { in: input.membershipIds },
    run: { periodStart: { gte: from, lt: until } },
  };
  const owner = new Map(periodsOf.map((period) => [period.membershipId, period.owner]));
  return {
    where: {
      currency: "INR",
      status: { in: ["finalized", "published"] },
      ...(periodsOf.length
        ? {
            OR: [
              own,
              ...periodsOf.map((period) => ({
                entityId: period.organizationId,
                membershipId: period.membershipId,
                run: {
                  periodStart: {
                    gte: from,
                    lt: period.before,
                    ...(input.before ? { lte: input.before } : {}),
                  },
                },
              })),
            ],
          }
        : own),
    } satisfies Prisma.PayslipWhereInput,
    /** The person's membership in the asking entity, whichever entity the payslip is from. */
    ownerOf: (membershipId: string) => owner.get(membershipId) ?? membershipId,
    /** The month each person left an earlier entity in, when it falls in this tax year so far. */
    lastMonths: periodsOf.flatMap((period) => {
      const lastDay = new Date(period.before.getTime() - 86_400_000);
      const start = new Date(Date.UTC(lastDay.getUTCFullYear(), lastDay.getUTCMonth(), 1));
      const counts = start >= from && (input.before ? start <= input.before : start < until);
      return counts
        ? [
            {
              ...period,
              periodYear: start.getUTCFullYear(),
              periodMonth: start.getUTCMonth() + 1,
            },
          ]
        : [];
    }),
  };
};
