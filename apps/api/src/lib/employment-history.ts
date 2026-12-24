import type { Prisma } from "./prisma.js";

/**
 * The only place where one entity may read another entity's records.
 *
 * Entity ids come from the move table and never from a request, records are bounded by the
 * date the person left, and the result is for reading only. Every write uses the current
 * membership.
 */
export type EmploymentPeriod = {
  membershipId: string;
  organizationId: string;
  organizationName: string;
  /** Only records dated before this day belong to the period. */
  before: Date;
};

type HistoryDb = Pick<Prisma.TransactionClient, "membership" | "employeeMove">;

type MoveRow = {
  fromMembershipId: string;
  fromOrganizationId: string;
  toMembershipId: string;
  effectiveOn: Date;
  fromOrganization: { name: string };
};

/** Walks one person's moves back from a membership, newest period first. */
export const earlierEmploymentsFrom = (
  moves: readonly MoveRow[],
  current: { id: string; organizationId: string },
): EmploymentPeriod[] => {
  const periods = new Map<string, EmploymentPeriod>();
  const visit = (membershipId: string, before: Date | null) => {
    for (const move of moves) {
      if (move.toMembershipId !== membershipId) continue;
      if (before && move.effectiveOn >= before) continue;
      const known = periods.get(move.fromMembershipId);
      if (known && known.before >= move.effectiveOn) continue;
      periods.set(move.fromMembershipId, {
        membershipId: move.fromMembershipId,
        organizationId: move.fromOrganizationId,
        organizationName: move.fromOrganization.name,
        before: move.effectiveOn,
      });
      visit(move.fromMembershipId, move.effectiveOn);
    }
  };
  visit(current.id, null);
  return [...periods.values()]
    .filter((period) => period.organizationId !== current.organizationId)
    .sort((a, b) => b.before.getTime() - a.before.getTime());
};

/** Earlier periods for several members of the signed-in entity. Members without any are absent. */
export const loadEarlierEmployments = async (
  db: HistoryDb,
  organizationId: string,
  membershipIds: string[],
): Promise<Map<string, EmploymentPeriod[]>> => {
  const result = new Map<string, EmploymentPeriod[]>();
  if (!membershipIds.length) return result;
  const members = await db.membership.findMany({
    where: { id: { in: membershipIds }, organizationId },
    select: { id: true, userId: true, organizationId: true },
  });
  if (!members.length) return result;
  const moves = await db.employeeMove.findMany({
    where: { userId: { in: members.map((member) => member.userId) } },
    select: {
      fromMembershipId: true,
      fromOrganizationId: true,
      toMembershipId: true,
      effectiveOn: true,
      fromOrganization: { select: { name: true } },
    },
  });
  for (const member of members) {
    const periods = earlierEmploymentsFrom(moves, member);
    if (periods.length) result.set(member.id, periods);
  }
  return result;
};

export const loadEarlierEmployment = async (
  db: HistoryDb,
  organizationId: string,
  membershipId: string,
) => (await loadEarlierEmployments(db, organizationId, [membershipId])).get(membershipId) ?? [];

/**
 * A where filter over one person's own records plus the bounded earlier ones. `build` names
 * the model's own columns; `before` is null for the signed-in entity.
 */
export const employmentScope = <T extends object>(
  own: { organizationId: string; membershipId: string },
  earlier: readonly EmploymentPeriod[],
  build: (ids: { organizationId: string; membershipId: string }, before: Date | null) => T,
): T | { OR: T[] } => {
  const current = build(
    { organizationId: own.organizationId, membershipId: own.membershipId },
    null,
  );
  if (!earlier.length) return current;
  return {
    OR: [
      current,
      ...earlier.map(({ organizationId, membershipId, before }) =>
        build({ organizationId, membershipId }, before),
      ),
    ],
  };
};

/** Name of the earlier entity a record came from, or null for the signed-in entity. */
export const fromEntityName = (earlier: readonly EmploymentPeriod[], organizationId: string) =>
  earlier.find((period) => period.organizationId === organizationId)?.organizationName ?? null;

/** True when a stint ended because the person moved to another entity, not because they left. */
export const isMoveEnd = (
  moves: ReadonlyArray<{ fromMembershipId: string; effectiveOn: Date }>,
  membershipId: string,
  lastDay: string | null,
) =>
  Boolean(lastDay) &&
  moves.some(
    (move) =>
      move.fromMembershipId === membershipId &&
      move.effectiveOn.getTime() === Date.parse(`${lastDay}T00:00:00.000Z`) + 86_400_000,
  );
