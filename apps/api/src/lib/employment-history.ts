import type { Prisma } from "./prisma.js";

/**
 * The only place where one entity may read another entity's records.
 *
 * Entity ids come from the move table and never from a request, records are bounded by the
 * date the person left, and the result is for reading only. Every write uses the current
 * membership.
 *
 * Only the person reads it, on their own pages. This entity's admins do not, apart from ID proofs
 * and the year's tax total.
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

/** The earlier periods when people look at their own records; none for anyone else, admins included. */
export const loadOwnEarlierEmployment = async (
  db: HistoryDb,
  organizationId: string,
  membershipId: string,
  viewerMembershipId: string | null | undefined,
) =>
  membershipId === viewerMembershipId
    ? loadEarlierEmployment(db, organizationId, membershipId)
    : [];

/**
 * The signed-in entity's member whose history holds one of an earlier entity's records, or null
 * when the record is not part of anyone's history here. Permission checks then run on that member.
 */
export const historyOwner = async (
  db: HistoryDb,
  organizationId: string,
  record: { organizationId: string; membershipId: string; on: Date },
) => {
  const member = await db.membership.findFirst({
    where: { organizationId, user: { memberships: { some: { id: record.membershipId } } } },
    select: { id: true, userId: true, departmentId: true, reportsToMembershipId: true },
  });
  if (!member) return null;
  const period = (await loadEarlierEmployment(db, organizationId, member.id)).find(
    (row) =>
      row.membershipId === record.membershipId &&
      row.organizationId === record.organizationId &&
      record.on < row.before,
  );
  return period ? { member, fromEntity: period.organizationName } : null;
};

/** What `firstDayHere` needs from a membership. */
export const FIRST_DAY_SELECT = {
  joinedOn: true,
  employmentStints: { select: { endedOn: true }, orderBy: { endedOn: "asc" }, take: 1 },
  movesIn: { select: { effectiveOn: true }, orderBy: { effectiveOn: "asc" }, take: 1 },
} as const satisfies Prisma.MembershipSelect;

/**
 * Someone's first day in this entity. `joinedOn` counts tenure from an earlier entity too, so
 * use this wherever the question is whether they worked here on a day.
 */
export const firstDayHere = (member: {
  joinedOn: Date | null;
  employmentStints?: Array<{ endedOn: Date }>;
  movesIn?: Array<{ effectiveOn: Date }>;
}) => {
  const movedIn = member.movesIn?.[0]?.effectiveOn;
  const firstEnd = member.employmentStints?.[0]?.endedOn;
  if (!movedIn || (firstEnd && firstEnd < movedIn)) return member.joinedOn;
  return movedIn;
};

/** Members already working here on a day, leaving out those who moved here later. */
export const hereOn = (day: Date): Prisma.MembershipWhereInput => ({
  joinedOn: { lte: day },
  OR: [
    { movesIn: { none: { effectiveOn: { gt: day } } } },
    { employmentStints: { some: { endedOn: { gte: day } } } },
  ],
});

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

/**
 * Whose records a list covers. `earlier` counts only when the list is about one person; a null
 * `membershipIds` means everyone in the entity.
 */
export const listScope = <T extends object>(
  args: {
    organizationId: string;
    membershipIds?: string[] | null;
    earlier?: readonly EmploymentPeriod[];
  },
  datedBefore: (before: Date) => T,
) => {
  const { organizationId, membershipIds, earlier } = args;
  if (!membershipIds) return { organizationId };
  if (!earlier?.length || membershipIds.length !== 1)
    return { organizationId, membershipId: { in: membershipIds } };
  return employmentScope(
    { organizationId, membershipId: membershipIds[0]! },
    earlier,
    (ids, before) => ({ ...ids, ...(before ? datedBefore(before) : {}) }),
  );
};

/** For records with no date of their own, such as documents: those added before the move. */
export const addedBefore = (
  ids: { organizationId: string; membershipId: string },
  before: Date | null,
) => ({ ...ids, ...(before ? { createdAt: { lt: before } } : {}) });

/** Name of the earlier entity a record came from, or null for the signed-in entity. */
export const fromEntityName = (earlier: readonly EmploymentPeriod[], organizationId: string) =>
  earlier.find((period) => period.organizationId === organizationId)?.organizationName ?? null;

/**
 * Marks a row from an earlier entity for the person's list: which entity it is from, under the
 * id the person has here. Rows of the signed-in entity stay as they are.
 */
export const historyLabel = (
  earlier: readonly EmploymentPeriod[],
  rowOrganizationId: string,
  membershipId: string | null,
) => {
  const fromEntity = fromEntityName(earlier, rowOrganizationId);
  return fromEntity && membershipId ? { membershipId, fromEntity } : {};
};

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

/**
 * Where members went, for those whose time here ended by a move. Only the entity they moved to
 * and the day; what happened to them there is not looked at.
 */
export const loadMovedTo = async (
  db: Pick<Prisma.TransactionClient, "employeeMove">,
  organizationId: string,
  members: Array<{ id: string; employmentStatus: string; lastWorkingDay: Date | null }>,
) => {
  const left = members.filter(
    (member) => member.employmentStatus === "exited" && member.lastWorkingDay,
  );
  const result = new Map<string, { entity: string; effectiveOn: string }>();
  if (!left.length) return result;
  const moves = await db.employeeMove.findMany({
    where: {
      fromOrganizationId: organizationId,
      OR: left.map((member) => ({
        fromMembershipId: member.id,
        effectiveOn: new Date(member.lastWorkingDay!.getTime() + 86_400_000),
      })),
    },
    select: {
      fromMembershipId: true,
      effectiveOn: true,
      toOrganization: { select: { name: true } },
    },
  });
  for (const move of moves) {
    result.set(move.fromMembershipId, {
      entity: move.toOrganization.name,
      effectiveOn: move.effectiveOn.toISOString().slice(0, 10),
    });
  }
  return result;
};
