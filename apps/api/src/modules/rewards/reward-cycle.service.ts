import type { RewardCycle } from "../../generated/prisma/client.js";
import { writeAuditLog } from "../../lib/audit.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import { badRequest, conflict, forbidden, notFound } from "../../lib/errors.js";
import { resolvePermissionHolders } from "../../lib/notification-recipients.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  notifyNominationRemoved,
  notifyNominationsOpen,
  notifyNominationsReopened,
  notifyVotesDropped,
  notifyVotingOpen,
  notifyVotingReopened,
  notifyWinnersAnnounced,
} from "../notifications/events/rewards.js";
import {
  AWARD_LABELS,
  AWARD_TYPES,
  checkAnnouncement,
  checkCitation,
  checkClosingDate,
  checkEndWithoutWinners,
  checkGroupCitation,
  checkNomination,
  checkOpenVoting,
  checkRemovalReason,
  checkStartPeriod,
  checkVote,
  doneKey,
  duePromotion,
  groupCitationReadiness,
  isCitationStale,
  isEligibleMember,
  isRewardPhase,
  leaders,
  newlyAddedWinners,
  OPEN_KEY,
  periodInTimeZone,
  periodLabel,
  phaseConflictMessage,
  removedWinners,
  sameWinners,
  suggestedWinners,
  tallyVotes,
  voteCategoryFor,
  votesInCurrentCategory,
  type AwardType,
  type CitationFreshness,
  type CycleAction,
  type RewardPhase,
  type WinnerSelection,
} from "./reward-cycle.rules.js";

type Tx = Prisma.TransactionClient;
type Db = Tx | typeof prisma;

export type RewardActor = {
  membershipId: string | null;
  userId: string | null;
  name: string | null;
};

export const REWARD_MESSAGES = {
  cycleNotFound: "Reward cycle not found.",
  nominationNotFound: "Nomination not found.",
  noOpenCycle: "There is no rewards cycle running right now.",
  nominationsClosed: "Nominations are closed for this month.",
  votingClosed: "Voting is not open right now.",
  notEmployee: "Only current employees can take part in Rewards & Recognition.",
} as const;

export type RewardAwardCategory = {
  key: string;
  label: string;
  description: string;
  builtIn: boolean;
};
const DEFAULT_AWARD_CATEGORIES: RewardAwardCategory[] = AWARD_TYPES.map((key) => ({
  key,
  label: AWARD_LABELS[key],
  description:
    key === "employee_choice"
      ? "Peer-recognised employee achievements"
      : "Recognition for leadership and impact",
  builtIn: true,
}));

export const listAwardCategories = async (entityId: string) => {
  const custom = await prisma.rewardAwardCategory.findMany({
    where: { entityId },
    orderBy: { createdAt: "asc" },
  });
  return [
    ...DEFAULT_AWARD_CATEGORIES,
    ...custom.map((row) => ({
      key: row.key,
      label: row.name,
      description: row.description,
      builtIn: false,
    })),
  ];
};

export const createAwardCategory = async (input: {
  entityId: string;
  name: string;
  description: string;
  actor: RewardActor;
}) => {
  const name = input.name.trim();
  const description = input.description.trim();
  if (name.length < 3 || name.length > 80)
    throw badRequest("Category name must be between 3 and 80 characters.");
  if (description.length < 3 || description.length > 240)
    throw badRequest("Add a short description of this award category.");
  const existing = await prisma.rewardAwardCategory.findMany({
    where: { entityId: input.entityId },
    select: { key: true, name: true },
  });
  if (
    DEFAULT_AWARD_CATEGORIES.some(
      (row) => row.label.toLocaleLowerCase() === name.toLocaleLowerCase(),
    ) ||
    existing.some((row) => row.name.toLocaleLowerCase() === name.toLocaleLowerCase())
  )
    throw conflict("An award category with this name already exists.");
  if (existing.length >= 8) throw badRequest("You can add up to 8 custom award categories.");
  const base =
    name
      .toLocaleLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "")
      .slice(0, 20) || "award";
  let key = `custom_${base}`.slice(0, 24);
  let suffix = 2;
  while (
    AWARD_TYPES.includes(key as (typeof AWARD_TYPES)[number]) ||
    existing.some((row) => row.key === key)
  ) {
    const tail = `_${suffix++}`;
    key = `${`custom_${base}`.slice(0, 24 - tail.length)}${tail}`;
  }
  const row = await prisma.rewardAwardCategory.create({
    data: { entityId: input.entityId, key, name, description },
  });
  await writeAuditLog(prisma, {
    organizationId: input.entityId,
    actorUserId: input.actor.userId,
    actorName: input.actor.name ?? "Unknown",
    actorType: "USER",
    action: "CREATE",
    module: "engagement",
    feature: "rewards_admin",
    entityType: "reward_award_category",
    entityId: row.id,
    description: `Added Rewards & Recognition category: ${name}`,
  });
  return {
    key: row.key,
    label: row.name,
    description: row.description,
    builtIn: false,
  } satisfies RewardAwardCategory;
};

const awardCategoriesFor = async (db: Db, entityId: string) => {
  const custom = await db.rewardAwardCategory.findMany({
    where: { entityId },
    orderBy: { createdAt: "asc" },
  });
  return [
    ...DEFAULT_AWARD_CATEGORIES,
    ...custom.map((row) => ({
      key: row.key,
      label: row.name,
      description: row.description,
      builtIn: false,
    })),
  ];
};

/* ------------------------------------------------------------------ people */

const eligibleMemberWhere = (entityId: string): Prisma.MembershipWhereInput => ({
  organizationId: entityId,
  isEmployed: true,
  employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
});

const standingSelect = {
  id: true,
  organizationId: true,
  isEmployed: true,
  employmentStatus: true,
} satisfies Prisma.MembershipSelect;

export const personSelect = {
  id: true,
  user: { select: { firstName: true, lastName: true, avatarUrl: true } },
  designation: { select: { name: true } },
  department: { select: { name: true } },
} satisfies Prisma.MembershipSelect;

type PersonRow = Prisma.MembershipGetPayload<{ select: typeof personSelect }>;

export type RewardPerson = {
  id: string;
  name: string;
  avatarUrl: string | null;
  designation: string | null;
  department: string | null;
};

/** Ballots and winner lists are seen by everyone, so a missing name never falls back to an email. */
export const UNNAMED_PERSON = "Unnamed colleague";

export const toPerson = (row: PersonRow): RewardPerson => ({
  id: row.id,
  name: `${row.user.firstName ?? ""} ${row.user.lastName ?? ""}`.trim() || UNNAMED_PERSON,
  avatarUrl: row.user.avatarUrl ?? null,
  designation: row.designation?.name ?? null,
  department: row.department?.name ?? null,
});

const loadPeople = async (db: Db, entityId: string, ids: Iterable<string>) => {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map<string, RewardPerson>();
  const rows = await db.membership.findMany({
    where: { organizationId: entityId, id: { in: unique } },
    select: personSelect,
  });
  return new Map(rows.map((row) => [row.id, toPerson(row)]));
};

const loadStanding = (db: Db, entityId: string, membershipId: string | null | undefined) =>
  membershipId
    ? db.membership.findFirst({
        where: { id: membershipId, organizationId: entityId },
        select: standingSelect,
      })
    : Promise.resolve(null);

/* ------------------------------------------------------------------ cycles */

const phaseOf = (cycle: RewardCycle): RewardPhase =>
  isRewardPhase(cycle.phase) ? cycle.phase : "announced";

export const cyclePeriod = (cycle: Pick<RewardCycle, "periodYear" | "periodMonth">) => ({
  year: cycle.periodYear,
  month: cycle.periodMonth,
});

export const cycleLabel = (cycle: Pick<RewardCycle, "periodYear" | "periodMonth">) =>
  periodLabel(cyclePeriod(cycle));

const audit = (
  tx: Tx,
  input: {
    entityId: string;
    actor: RewardActor | null;
    action: string;
    entityType?: string;
    resourceId: string;
    description: string;
    metadata?: Record<string, unknown>;
  },
) =>
  writeAuditLog(tx, {
    organizationId: input.entityId,
    actorUserId: input.actor?.userId ?? null,
    actorName: input.actor ? input.actor.name || "Unknown" : "System",
    actorType: input.actor ? "USER" : "SYSTEM",
    action: input.action,
    module: "engagement",
    feature: "rewards_admin",
    entityType: input.entityType ?? "reward_cycle",
    entityId: input.resourceId,
    description: input.description,
    metadata: input.metadata ?? null,
  });

/** Saves the step a passed closing date owes. Must run inside the cycle lock. */
const applyDuePromotion = async (tx: Tx, cycle: RewardCycle, now: Date) => {
  const due = duePromotion(
    {
      phase: phaseOf(cycle),
      nominationClosesAt: cycle.nominationClosesAt,
      votingClosesAt: cycle.votingClosesAt,
    },
    now,
  );
  if (!due) return cycle;
  const updated = await tx.rewardCycle.update({
    where: { id: cycle.id },
    data:
      due.to === "review"
        ? { phase: "review", nominationClosedAt: due.closedAt }
        : { phase: "closed", votingClosedAt: due.closedAt },
  });
  await audit(tx, {
    entityId: cycle.entityId,
    actor: null,
    action: "UPDATE",
    resourceId: cycle.id,
    description:
      due.to === "review"
        ? `Nominations for ${cycleLabel(cycle)} closed on their closing date`
        : `Voting for ${cycleLabel(cycle)} closed on its closing date`,
    metadata: { from: cycle.phase, to: due.to },
  });
  return updated;
};

/**
 * Every rewards write locks its cycle row first and then reads. MySQL's default
 * REPEATABLE READ fixes the snapshot at the first read, before the lock is granted,
 * so a request that waited on the lock would miss rows the holder just committed.
 */
const cycleTransaction = <T>(work: (tx: Tx) => Promise<T>) =>
  prisma.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });

/** Locks the cycle row for the rest of the transaction and applies any due promotion. */
const lockCycle = async (tx: Tx, entityId: string, cycleId: string, now: Date) => {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM hrms_ce_reward_cycles
    WHERE id = ${cycleId} AND entityId = ${entityId}
    FOR UPDATE
  `;
  if (!rows.length) throw notFound(REWARD_MESSAGES.cycleNotFound);
  const cycle = await tx.rewardCycle.findUniqueOrThrow({ where: { id: cycleId } });
  return applyDuePromotion(tx, cycle, now);
};

const assertPhase = (cycle: RewardCycle, action: CycleAction) => {
  const message = phaseConflictMessage(action, phaseOf(cycle));
  if (message) throw conflict(message);
};

/** Lazy deadline step for reads. Nothing runs on a timer. */
export const promoteDueCycles = async (entityId: string, now = new Date()) => {
  const due = await prisma.rewardCycle.findMany({
    where: {
      entityId,
      OR: [
        { phase: "nomination", nominationClosesAt: { lte: now } },
        { phase: "voting", votingClosesAt: { lte: now } },
      ],
    },
    select: { id: true },
  });
  for (const row of due) {
    await cycleTransaction((tx) => lockCycle(tx, entityId, row.id, now));
  }
};

export const findOpenCycle = (db: Db, entityId: string) =>
  db.rewardCycle.findUnique({
    where: { entityId_openKey: { entityId, openKey: OPEN_KEY } },
  });

const organizationTimeZone = async (entityId: string) =>
  (
    await prisma.organization.findUnique({
      where: { id: entityId },
      select: { timezone: true },
    })
  )?.timezone ?? null;

export const currentPeriod = async (entityId: string, now = new Date()) =>
  periodInTimeZone(now, await organizationTimeZone(entityId));

/* --------------------------------------------------------- nominee snapshots */

/** Distinct nominees with at least one active nomination who are still eligible. */
export const activeNomineeIds = async (db: Db, entityId: string, cycleId: string) => {
  const rows = await db.rewardNomination.findMany({
    where: {
      cycleId,
      entityId,
      status: "active",
      nominee: eligibleMemberWhere(entityId),
    },
    select: { nomineeMembershipId: true },
    distinct: ["nomineeMembershipId"],
  });
  return rows.map((row) => row.nomineeMembershipId).toSorted();
};

const freshnessOf = (
  citations: ReadonlyArray<{ nomineeMembershipId: string; updatedAt: Date }>,
  activeNominations: ReadonlyArray<{ nomineeMembershipId: string; updatedAt: Date }>,
): CitationFreshness => {
  const nominatedAt = new Map<string, Date>();
  for (const row of activeNominations) {
    const seen = nominatedAt.get(row.nomineeMembershipId);
    if (!seen || seen < row.updatedAt) nominatedAt.set(row.nomineeMembershipId, row.updatedAt);
  }
  return {
    citedAt: new Map(citations.map((row) => [row.nomineeMembershipId, row.updatedAt])),
    nominatedAt,
  };
};

const citationFreshness = async (db: Db, cycleId: string) => {
  const select = { nomineeMembershipId: true, updatedAt: true } as const;
  const [citations, nominations] = await Promise.all([
    db.rewardGroupCitation.findMany({ where: { cycleId }, select }),
    db.rewardNomination.findMany({ where: { cycleId, status: "active" }, select }),
  ]);
  return freshnessOf(citations, nominations);
};

/** Members who currently hold the Leadership Choice permission. */
const leadershipPickerIds = async (db: Db, entityId: string) =>
  new Set(
    (
      await resolvePermissionHolders(db, {
        organizationId: entityId,
        permissions: ["rewards.leadership_pick"],
      })
    )
      .filter((row) => row.permissions.includes("rewards.leadership_pick"))
      .map((row) => row.membershipId),
  );

/** Votes from voters who are still eligible, in the category each voter belongs to today. */
const countedVotes = async (
  db: Db,
  entityId: string,
  cycleId: string,
  pickers?: ReadonlySet<string>,
) => {
  const [votes, holders] = await Promise.all([
    db.rewardVote.findMany({
      where: { cycleId, entityId, voter: eligibleMemberWhere(entityId) },
      select: { voterMembershipId: true, nomineeMembershipId: true, category: true },
    }),
    pickers ?? leadershipPickerIds(db, entityId),
  ]);
  return votesInCurrentCategory(votes, holders);
};

/** Voters holding a vote for someone who is no longer on the ballot. */
const votersOffBallot = async (db: Db, entityId: string, cycleId: string) => {
  const active = await activeNomineeIds(db, entityId, cycleId);
  const rows = await db.rewardVote.findMany({
    where: { cycleId, entityId, nomineeMembershipId: { notIn: active } },
    select: { voterMembershipId: true },
    distinct: ["voterMembershipId"],
  });
  return rows.map((row) => row.voterMembershipId);
};

/**
 * A nomination left the ballot. The group citation may quote it, so it is cleared for
 * HR to rewrite. Votes for the nominee are kept but no longer count, so the voter can
 * be told to pick again when voting opens.
 */
const afterNominationLeft = async (tx: Tx, cycleId: string, nomineeId: string) => {
  const cleared = await tx.rewardGroupCitation.deleteMany({
    where: { cycleId, nomineeMembershipId: nomineeId },
  });
  const remaining = await tx.rewardNomination.count({
    where: { cycleId, nomineeMembershipId: nomineeId, status: "active" },
  });
  return { groupCitationCleared: cleared.count > 0, stillNominated: remaining > 0 };
};

/* ===================================================================== admin */

export const listCycles = async (entityId: string, now = new Date()) => {
  await promoteDueCycles(entityId, now);
  const cycles = await prisma.rewardCycle.findMany({
    where: { entityId },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
    include: {
      _count: {
        select: { nominations: { where: { status: "active" } }, votes: true, winners: true },
      },
    },
  });
  const nominees = await prisma.rewardNomination.groupBy({
    by: ["cycleId", "nomineeMembershipId"],
    where: { entityId, status: "active" },
  });
  const nomineeCount = new Map<string, number>();
  for (const row of nominees) {
    nomineeCount.set(row.cycleId, (nomineeCount.get(row.cycleId) ?? 0) + 1);
  }
  return {
    current: await currentPeriod(entityId, now),
    cycles: cycles.map((cycle) => ({
      cycle,
      nominations: cycle._count.nominations,
      nominees: nomineeCount.get(cycle.id) ?? 0,
      votes: cycle._count.votes,
      winners: cycle._count.winners,
    })),
  };
};

export const startCycle = async (input: {
  entityId: string;
  actor: RewardActor;
  year: number;
  month: number;
  nominationClosesAt: Date;
  now?: Date;
}) => {
  const now = input.now ?? new Date();
  const period = { year: input.year, month: input.month };
  const periodCheck = checkStartPeriod(period, await currentPeriod(input.entityId, now));
  if (!periodCheck.ok) throw badRequest(periodCheck.message);
  const dateCheck = checkClosingDate(input.nominationClosesAt, now, "nomination");
  if (!dateCheck.ok) throw badRequest(dateCheck.message);

  let cycle: RewardCycle;
  try {
    cycle = await cycleTransaction(async (tx) => {
      const created = await tx.rewardCycle.create({
        data: {
          entityId: input.entityId,
          periodYear: input.year,
          periodMonth: input.month,
          phase: "nomination",
          openKey: OPEN_KEY,
          nominationOpenedAt: now,
          nominationClosesAt: input.nominationClosesAt,
          createdByMembershipId: input.actor.membershipId,
        },
      });
      await audit(tx, {
        entityId: input.entityId,
        actor: input.actor,
        action: "CREATE",
        resourceId: created.id,
        description: `Started Rewards & Recognition for ${periodLabel(period)}`,
        metadata: { nominationClosesAt: input.nominationClosesAt.toISOString() },
      });
      return created;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const samePeriod = await prisma.rewardCycle.findUnique({
        where: {
          entityId_periodYear_periodMonth: {
            entityId: input.entityId,
            periodYear: input.year,
            periodMonth: input.month,
          },
        },
        select: { id: true },
      });
      throw conflict(
        samePeriod
          ? `A cycle for ${periodLabel(period)} already exists.`
          : "Finish the current cycle before starting another one.",
      );
    }
    throw error;
  }
  await notifyNominationsOpen(cycle, input.actor.membershipId);
  return cycle;
};

export const getCycle = async (entityId: string, cycleId: string, now = new Date()) => {
  await promoteDueCycles(entityId, now);
  const cycle = await prisma.rewardCycle.findFirst({ where: { id: cycleId, entityId } });
  if (!cycle) throw notFound(REWARD_MESSAGES.cycleNotFound);
  return cycle;
};

/** Everything HR needs to review a cycle: nominees, every citation, group citations, counts. */
export const cycleDetail = async (entityId: string, cycleId: string, now = new Date()) => {
  const cycle = await getCycle(entityId, cycleId, now);
  const pickers = await leadershipPickerIds(prisma, entityId);
  const [
    nominations,
    groupCitations,
    votes,
    active,
    winners,
    eligibleVoters,
    leadershipEligible,
    awardCategories,
  ] = await Promise.all([
    prisma.rewardNomination.findMany({
      where: { cycleId, entityId },
      orderBy: { createdAt: "asc" },
    }),
    prisma.rewardGroupCitation.findMany({ where: { cycleId } }),
    countedVotes(prisma, entityId, cycleId, pickers),
    activeNomineeIds(prisma, entityId, cycleId),
    prisma.rewardWinner.findMany({ where: { cycleId }, orderBy: { createdAt: "asc" } }),
    prisma.membership.count({ where: eligibleMemberWhere(entityId) }),
    pickers.size
      ? prisma.membership.count({
          where: { ...eligibleMemberWhere(entityId), id: { in: [...pickers] } },
        })
      : Promise.resolve(0),
    awardCategoriesFor(prisma, entityId),
  ]);
  const people = await loadPeople(prisma, entityId, [
    ...nominations.flatMap((row) => [
      row.nomineeMembershipId,
      row.nominatorMembershipId,
      ...(row.removedByMembershipId ? [row.removedByMembershipId] : []),
    ]),
    ...winners.map((row) => row.membershipId),
  ]);
  const activeSet = new Set(active);
  const citationByNominee = new Map(groupCitations.map((row) => [row.nomineeMembershipId, row]));
  const freshness = freshnessOf(
    groupCitations,
    nominations.filter((row) => row.status === "active"),
  );
  const ballotVotes = votes.filter((vote) => activeSet.has(vote.nomineeMembershipId));
  const votersIn = (award: AwardType) =>
    new Set(
      ballotVotes.filter((vote) => vote.category === award).map((vote) => vote.voterMembershipId),
    ).size;
  const tallies = Object.fromEntries(
    awardCategories.map(({ key }) => [
      key,
      new Map(tallyVotes(votes, key, active).map((row) => [row.membershipId, row.votes])),
    ]),
  ) as Record<string, Map<string, number>>;

  const nomineeIds = [...new Set(nominations.map((row) => row.nomineeMembershipId))];
  const nominees = nomineeIds
    .map((nomineeId) => {
      const rows = nominations.filter((row) => row.nomineeMembershipId === nomineeId);
      return {
        person: people.get(nomineeId) ?? null,
        membershipId: nomineeId,
        onBallot: activeSet.has(nomineeId),
        activeNominations: rows.filter((row) => row.status === "active").length,
        nominations: rows.map((row) => ({
          ...row,
          nominator: people.get(row.nominatorMembershipId) ?? null,
          removedBy: row.removedByMembershipId
            ? (people.get(row.removedByMembershipId) ?? null)
            : null,
        })),
        groupCitation: citationByNominee.get(nomineeId) ?? null,
        groupCitationStale: activeSet.has(nomineeId) && isCitationStale(freshness, nomineeId),
        votes: Object.fromEntries(
          awardCategories.map(({ key }) => [key, tallies[key]?.get(nomineeId) ?? 0]),
        ),
      };
    })
    .toSorted(
      (a, b) =>
        Number(b.onBallot) - Number(a.onBallot) ||
        b.activeNominations - a.activeNominations ||
        (a.person?.name ?? "").localeCompare(b.person?.name ?? ""),
    );

  const employeeChoiceEligible = Math.max(0, eligibleVoters - leadershipEligible);
  return {
    cycle,
    nominees,
    readiness: groupCitationReadiness(active, freshness),
    categories: awardCategories,
    voters: Object.fromEntries([
      ...awardCategories.map(({ key }) => [key, votersIn(key)] as const),
      ["eligible", eligibleVoters],
    ]),
    eligibleByCategory: Object.fromEntries(
      awardCategories.map(({ key, builtIn }) => [
        key,
        !builtIn
          ? eligibleVoters
          : key === "leadership_choice"
            ? leadershipEligible
            : employeeChoiceEligible,
      ]),
    ),
    winners: winners.map((row) => ({ ...row, person: people.get(row.membershipId) ?? null })),
  };
};

export const results = async (entityId: string, cycleId: string, now = new Date()) => {
  const cycle = await getCycle(entityId, cycleId, now);
  const [active, votes, winners, awardCategories] = await Promise.all([
    activeNomineeIds(prisma, entityId, cycleId),
    countedVotes(prisma, entityId, cycleId),
    prisma.rewardWinner.findMany({ where: { cycleId } }),
    awardCategoriesFor(prisma, entityId),
  ]);
  const people = await loadPeople(prisma, entityId, [
    ...active,
    ...winners.map((row) => row.membershipId),
  ]);
  const activeSet = new Set(active);
  const awards = awardCategories.map(({ key: award, label }) => {
    const tally = tallyVotes(votes, award, active);
    const lead = leaders(tally);
    // Earlier winners who have since left stay listed so a correction can untick them.
    const leftWinners = winners
      .filter((row) => row.awardType === award && !activeSet.has(row.membershipId))
      .map((row) => ({
        membershipId: row.membershipId,
        votes: row.voteCount,
        person: people.get(row.membershipId) ?? null,
        left: true,
      }));
    return {
      award,
      label,
      tally: [
        ...tally.map((row) => ({
          ...row,
          person: people.get(row.membershipId) ?? null,
          left: false,
        })),
        ...leftWinners,
      ],
      topVotes: lead.top,
      leaderIds: lead.ids,
      tied: lead.tied,
      suggested: suggestedWinners(tally),
      winners: winners
        .filter((row) => row.awardType === award)
        .map((row) => ({ ...row, person: people.get(row.membershipId) ?? null })),
    };
  });
  return { cycle, awards, nomineeCount: active.length };
};

type PhaseChange = { entityId: string; cycleId: string; actor: RewardActor; now?: Date };

const transition = async <T>(
  input: PhaseChange,
  action: CycleAction,
  apply: (tx: Tx, cycle: RewardCycle, now: Date) => Promise<T>,
) => {
  const now = input.now ?? new Date();
  return cycleTransaction(async (tx) => {
    const cycle = await lockCycle(tx, input.entityId, input.cycleId, now);
    assertPhase(cycle, action);
    return apply(tx, cycle, now);
  });
};

export const closeNominations = (input: PhaseChange) =>
  transition(input, "close_nominations", async (tx, cycle, now) => {
    const updated = await tx.rewardCycle.update({
      where: { id: cycle.id },
      data: { phase: "review", nominationClosedAt: now },
    });
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "UPDATE",
      resourceId: cycle.id,
      description: `Closed nominations early for ${cycleLabel(cycle)}`,
      metadata: { from: "nomination", to: "review" },
    });
    return updated;
  });

/** Voting can only run on a ballot with nominees whose group citations are up to date. */
const assertBallotReady = async (tx: Tx, cycle: RewardCycle) => {
  const active = await activeNomineeIds(tx, cycle.entityId, cycle.id);
  const ready = checkOpenVoting(active, await citationFreshness(tx, cycle.id));
  if (!ready.ok) throw conflict(ready.message);
  return active;
};

export const openVoting = async (input: PhaseChange & { votingClosesAt: Date }) => {
  const updated = await transition(input, "open_voting", async (tx, cycle, now) => {
    const dateCheck = checkClosingDate(input.votingClosesAt, now, "voting");
    if (!dateCheck.ok) throw badRequest(dateCheck.message);
    const active = await assertBallotReady(tx, cycle);
    const row = await tx.rewardCycle.update({
      where: { id: cycle.id },
      data: {
        phase: "voting",
        votingOpenedAt: now,
        votingClosesAt: input.votingClosesAt,
        votingClosedAt: null,
      },
    });
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "UPDATE",
      resourceId: cycle.id,
      description: `Opened voting for ${cycleLabel(cycle)} with ${active.length} nominee${active.length === 1 ? "" : "s"}`,
      metadata: { from: "review", to: "voting", votingClosesAt: input.votingClosesAt },
    });
    return { row, dropped: await votersOffBallot(tx, cycle.entityId, cycle.id) };
  });
  await notifyVotingOpen(updated.row, input.actor.membershipId);
  await notifyVotesDropped(updated.row, updated.dropped, input.actor.membershipId);
  return updated.row;
};

export const closeVoting = (input: PhaseChange) =>
  transition(input, "close_voting", async (tx, cycle, now) => {
    const updated = await tx.rewardCycle.update({
      where: { id: cycle.id },
      data: { phase: "closed", votingClosedAt: now },
    });
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "UPDATE",
      resourceId: cycle.id,
      description: `Closed voting early for ${cycleLabel(cycle)}`,
      metadata: { from: "voting", to: "closed" },
    });
    return updated;
  });

/** Back to nominations. Nominations and votes are kept; voting needs to be opened again. */
export const reopenNominations = async (input: PhaseChange & { nominationClosesAt: Date }) => {
  const updated = await transition(input, "reopen_nominations", async (tx, cycle, now) => {
    const dateCheck = checkClosingDate(input.nominationClosesAt, now, "nomination");
    if (!dateCheck.ok) throw badRequest(dateCheck.message);
    const updated = await tx.rewardCycle.update({
      where: { id: cycle.id },
      data: {
        phase: "nomination",
        nominationClosesAt: input.nominationClosesAt,
        nominationClosedAt: null,
        votingOpenedAt: null,
        votingClosesAt: null,
        votingClosedAt: null,
      },
    });
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "UPDATE",
      resourceId: cycle.id,
      description: `Reopened nominations for ${cycleLabel(cycle)}`,
      metadata: {
        from: cycle.phase,
        to: "nomination",
        nominationClosesAt: input.nominationClosesAt,
      },
    });
    return updated;
  });
  await notifyNominationsReopened(updated, input.actor.membershipId);
  return updated;
};

export const reopenVoting = async (input: PhaseChange & { votingClosesAt: Date }) => {
  const updated = await transition(input, "reopen_voting", async (tx, cycle, now) => {
    const dateCheck = checkClosingDate(input.votingClosesAt, now, "voting");
    if (!dateCheck.ok) throw badRequest(dateCheck.message);
    await assertBallotReady(tx, cycle);
    const row = await tx.rewardCycle.update({
      where: { id: cycle.id },
      data: { phase: "voting", votingClosesAt: input.votingClosesAt, votingClosedAt: null },
    });
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "UPDATE",
      resourceId: cycle.id,
      description: `Reopened voting for ${cycleLabel(cycle)}`,
      metadata: { from: "closed", to: "voting", votingClosesAt: input.votingClosesAt },
    });
    return { row, dropped: await votersOffBallot(tx, cycle.entityId, cycle.id) };
  });
  await notifyVotingReopened(updated.row, input.actor.membershipId);
  await notifyVotesDropped(updated.row, updated.dropped, input.actor.membershipId);
  return updated.row;
};

export const editDeadline = (
  input: PhaseChange & { which: "nomination" | "voting"; closesAt: Date },
) =>
  transition(
    input,
    input.which === "nomination" ? "edit_nomination_deadline" : "edit_voting_deadline",
    async (tx, cycle, now) => {
      const dateCheck = checkClosingDate(input.closesAt, now, input.which);
      if (!dateCheck.ok) throw badRequest(dateCheck.message);
      const previous =
        input.which === "nomination" ? cycle.nominationClosesAt : cycle.votingClosesAt;
      const updated = await tx.rewardCycle.update({
        where: { id: cycle.id },
        data:
          input.which === "nomination"
            ? { nominationClosesAt: input.closesAt }
            : { votingClosesAt: input.closesAt },
      });
      await audit(tx, {
        entityId: cycle.entityId,
        actor: input.actor,
        action: "UPDATE",
        resourceId: cycle.id,
        description: `Changed the ${input.which} closing date for ${cycleLabel(cycle)}`,
        metadata: { previous: previous?.toISOString() ?? null, next: input.closesAt },
      });
      return updated;
    },
  );

export const saveGroupCitation = (
  input: PhaseChange & { nomineeMembershipId: string; text: string },
) =>
  transition(input, "edit_group_citation", async (tx, cycle) => {
    const checked = checkGroupCitation(input.text);
    if (!checked.ok) throw badRequest(checked.message);
    const active = await activeNomineeIds(tx, cycle.entityId, cycle.id);
    if (!active.includes(input.nomineeMembershipId)) {
      throw conflict("This person has no active nomination this month.");
    }
    const existing = await tx.rewardGroupCitation.findUnique({
      where: {
        cycleId_nomineeMembershipId: {
          cycleId: cycle.id,
          nomineeMembershipId: input.nomineeMembershipId,
        },
      },
    });
    const row = await tx.rewardGroupCitation.upsert({
      where: {
        cycleId_nomineeMembershipId: {
          cycleId: cycle.id,
          nomineeMembershipId: input.nomineeMembershipId,
        },
      },
      create: {
        cycleId: cycle.id,
        entityId: cycle.entityId,
        nomineeMembershipId: input.nomineeMembershipId,
        text: checked.text,
        updatedByMembershipId: input.actor.membershipId,
      },
      update: { text: checked.text, updatedByMembershipId: input.actor.membershipId },
    });
    const people = await loadPeople(tx, cycle.entityId, [input.nomineeMembershipId]);
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: existing ? "UPDATE" : "CREATE",
      entityType: "reward_group_citation",
      resourceId: row.id,
      description: `${existing ? "Updated" : "Wrote"} the group citation for ${people.get(input.nomineeMembershipId)?.name ?? "a nominee"} (${cycleLabel(cycle)})`,
    });
    return row;
  });

export const removeNomination = async (input: {
  entityId: string;
  nominationId: string;
  reason: string;
  actor: RewardActor;
  now?: Date;
}) => {
  const now = input.now ?? new Date();
  const reason = checkRemovalReason(input.reason);
  if (!reason.ok) throw badRequest(reason.message);
  const nomination = await prisma.rewardNomination.findFirst({
    where: { id: input.nominationId, entityId: input.entityId },
    select: { cycleId: true },
  });
  if (!nomination) throw notFound(REWARD_MESSAGES.nominationNotFound);

  const outcome = await cycleTransaction(async (tx) => {
    const cycle = await lockCycle(tx, input.entityId, nomination.cycleId, now);
    assertPhase(cycle, "remove_nomination");
    const row = await tx.rewardNomination.findUniqueOrThrow({ where: { id: input.nominationId } });
    if (row.status !== "active") {
      throw conflict("This nomination was already withdrawn or removed. Refresh to see it.");
    }
    const removed = await tx.rewardNomination.update({
      where: { id: row.id },
      data: {
        status: "removed",
        removedAt: now,
        removedByMembershipId: input.actor.membershipId,
        removalReason: reason.text,
      },
    });
    const effect = await afterNominationLeft(tx, cycle.id, row.nomineeMembershipId);
    const people = await loadPeople(tx, cycle.entityId, [
      row.nomineeMembershipId,
      row.nominatorMembershipId,
    ]);
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "DELETE",
      entityType: "reward_nomination",
      resourceId: row.id,
      description: `Removed ${people.get(row.nominatorMembershipId)?.name ?? "a member"}'s nomination of ${people.get(row.nomineeMembershipId)?.name ?? "a member"} (${cycleLabel(cycle)})`,
      metadata: { reason: reason.text, groupCitationCleared: effect.groupCitationCleared },
    });
    return { cycle, removed, effect, nomineeName: people.get(row.nomineeMembershipId)?.name };
  });
  await notifyNominationRemoved({
    cycle: outcome.cycle,
    nomination: outcome.removed,
    nomineeName: outcome.nomineeName ?? "your colleague",
    actorMembershipId: input.actor.membershipId,
  });
  return outcome;
};

const winnerRows = async (
  tx: Tx,
  cycle: RewardCycle,
  picks: Array<{ awardType: AwardType; membershipId: string }>,
  actor: RewardActor,
  now: Date,
) => {
  if (!picks.length) return;
  const [active, votes, citations, nominations] = await Promise.all([
    activeNomineeIds(tx, cycle.entityId, cycle.id),
    countedVotes(tx, cycle.entityId, cycle.id),
    tx.rewardGroupCitation.findMany({ where: { cycleId: cycle.id } }),
    tx.rewardNomination.findMany({
      where: { cycleId: cycle.id, status: "active" },
      orderBy: { createdAt: "asc" },
      select: { nomineeMembershipId: true, citation: true },
    }),
  ]);
  const categories = await awardCategoriesFor(tx, cycle.entityId);
  const tallies = Object.fromEntries(
    categories.map(({ key }) => [
      key,
      new Map(tallyVotes(votes, key, active).map((row) => [row.membershipId, row.votes])),
    ]),
  ) as Record<string, Map<string, number>>;
  const citationFor = (membershipId: string) =>
    citations.find((row) => row.nomineeMembershipId === membershipId)?.text ??
    nominations
      .filter((row) => row.nomineeMembershipId === membershipId)
      .map((row) => row.citation)
      .join("\n\n");
  await tx.rewardWinner.createMany({
    data: picks.map((pick) => ({
      cycleId: cycle.id,
      entityId: cycle.entityId,
      membershipId: pick.membershipId,
      awardType: pick.awardType,
      voteCount: tallies[pick.awardType].get(pick.membershipId) ?? 0,
      finalCitation: citationFor(pick.membershipId),
      announcedAt: now,
      announcedByMembershipId: actor.membershipId,
    })),
  });
};

const picksOf = (winners: WinnerSelection) =>
  Object.entries(winners).flatMap(([awardType, memberships]) =>
    memberships.map((membershipId) => ({ awardType, membershipId })),
  );

const describeWinners = async (db: Db, entityId: string, winners: WinnerSelection) => {
  const people = await loadPeople(
    db,
    entityId,
    picksOf(winners).map((pick) => pick.membershipId),
  );
  const labels = Object.fromEntries(
    (await awardCategoriesFor(db, entityId)).map(({ key, label }) => [key, label]),
  );
  return Object.entries(winners)
    .filter(([, ids]) => ids.length)
    .map(
      ([award, ids]) =>
        `${labels[award] ?? award}: ${ids.map((id) => people.get(id)?.name ?? "a member").join(", ")}`,
    )
    .join("; ");
};

export const announceWinners = async (
  input: PhaseChange & { winners: Partial<WinnerSelection> },
) => {
  const outcome = await transition(input, "announce", async (tx, cycle, now) => {
    const active = await activeNomineeIds(tx, cycle.entityId, cycle.id);
    const categories = await awardCategoriesFor(tx, cycle.entityId);
    const checked = checkAnnouncement(
      input.winners,
      active,
      categories.map(({ key }) => key),
      Object.fromEntries(categories.map(({ key, label }) => [key, label])),
    );
    if (!checked.ok) throw badRequest(checked.message);
    await winnerRows(tx, cycle, picksOf(checked.winners), input.actor, now);
    const updated = await tx.rewardCycle.update({
      where: { id: cycle.id },
      data: {
        phase: "announced",
        openKey: doneKey(cycle.id),
        announcedAt: now,
        announcedByMembershipId: input.actor.membershipId,
      },
    });
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "APPROVE",
      resourceId: cycle.id,
      description: `Announced winners for ${cycleLabel(cycle)}. ${await describeWinners(tx, cycle.entityId, checked.winners)}`,
    });
    return { cycle: updated, winners: checked.winners };
  });
  await notifyWinnersAnnounced({
    cycle: outcome.cycle,
    winners: outcome.winners,
    categoryLabels: Object.fromEntries(
      (await listAwardCategories(input.entityId)).map(({ key, label }) => [key, label]),
    ),
    added: picksOf(outcome.winners),
    removed: [],
    correction: false,
    actorMembershipId: input.actor.membershipId,
  });
  return outcome.cycle;
};

export const endWithoutWinners = (input: PhaseChange) =>
  transition(input, "end_without_winners", async (tx, cycle, now) => {
    const active = await activeNomineeIds(tx, cycle.entityId, cycle.id);
    const checked = checkEndWithoutWinners(active);
    if (!checked.ok) throw conflict(checked.message);
    const everNominated = await tx.rewardNomination.count({ where: { cycleId: cycle.id } });
    const updated = await tx.rewardCycle.update({
      where: { id: cycle.id },
      data: {
        phase: "announced",
        openKey: doneKey(cycle.id),
        endedWithoutWinners: true,
        announcedAt: now,
        announcedByMembershipId: input.actor.membershipId,
      },
    });
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "UPDATE",
      resourceId: cycle.id,
      description: `Ended ${cycleLabel(cycle)} without winners (${everNominated ? "no nominees left on the ballot" : "nobody was nominated"})`,
    });
    return updated;
  });

export const correctAnnouncement = async (
  input: PhaseChange & { winners: Partial<WinnerSelection> },
) => {
  const outcome = await transition(input, "correct_announcement", async (tx, cycle, now) => {
    if (cycle.endedWithoutWinners) {
      throw conflict("This cycle ended without winners, so there is nothing to correct.");
    }
    const active = await activeNomineeIds(tx, cycle.entityId, cycle.id);
    const previous = await tx.rewardWinner.findMany({ where: { cycleId: cycle.id } });
    // Someone who has since left can stay a winner, but cannot be newly added.
    const allowed = [...new Set([...active, ...previous.map((row) => row.membershipId)])];
    const categories = await awardCategoriesFor(tx, cycle.entityId);
    const checked = checkAnnouncement(
      input.winners,
      allowed,
      categories.map(({ key }) => key),
      Object.fromEntries(categories.map(({ key, label }) => [key, label])),
    );
    if (!checked.ok) throw badRequest(checked.message);
    if (sameWinners(previous, checked.winners)) {
      throw conflict("These are already the announced winners.");
    }
    const added = newlyAddedWinners(previous, checked.winners);
    const addedFromBallot = added.filter((pick) => active.includes(pick.membershipId));
    if (addedFromBallot.length !== added.length) {
      throw badRequest("Only this month's nominees can win.");
    }
    const removed = removedWinners(previous, checked.winners);
    const removedKeys = new Set(removed.map((pick) => `${pick.awardType}:${pick.membershipId}`));
    const dropped = previous.filter((row) =>
      removedKeys.has(`${row.awardType}:${row.membershipId}`),
    );
    if (dropped.length) {
      await tx.rewardWinner.deleteMany({ where: { id: { in: dropped.map((row) => row.id) } } });
    }
    await winnerRows(tx, cycle, added, input.actor, now);
    await audit(tx, {
      entityId: cycle.entityId,
      actor: input.actor,
      action: "UPDATE",
      resourceId: cycle.id,
      description: `Corrected the winners for ${cycleLabel(cycle)}. ${await describeWinners(tx, cycle.entityId, checked.winners)}`,
      metadata: {
        added: added.length,
        removed,
      },
    });
    return { cycle, winners: checked.winners, added, removed };
  });
  await notifyWinnersAnnounced({
    cycle: outcome.cycle,
    winners: outcome.winners,
    categoryLabels: Object.fromEntries(
      (await listAwardCategories(input.entityId)).map(({ key, label }) => [key, label]),
    ),
    added: outcome.added,
    removed: outcome.removed,
    correction: true,
    actorMembershipId: input.actor.membershipId,
  });
  return outcome.cycle;
};

/* ================================================================== employee */

type Participant = { entityId: string; membershipId: string | null; permissions: string[] };

const requireParticipant = async (db: Db, input: Participant) => {
  const standing = await loadStanding(db, input.entityId, input.membershipId);
  if (!isEligibleMember(standing, input.entityId)) throw forbidden(REWARD_MESSAGES.notEmployee);
  return standing!;
};

const openCycleOrThrow = async (tx: Tx, entityId: string, now: Date) => {
  const open = await findOpenCycle(tx, entityId);
  if (!open) throw conflict(REWARD_MESSAGES.noOpenCycle);
  return lockCycle(tx, entityId, open.id, now);
};

const yearRange = (year: number) => ({ periodYear: year });

/**
 * My vote in the category I belong to today. A vote cast under the other category
 * no longer counts, and a vote for someone who left the ballot is flagged.
 */
const myVoteIn = async (cycleId: string, me: string, category: AwardType, active: string[]) => {
  const rows = await prisma.rewardVote.findMany({
    where: { cycleId, voterMembershipId: me },
    select: { nomineeMembershipId: true, category: true, updatedAt: true },
  });
  const vote = rows.find((row) => row.category === category) ?? null;
  const builtIn = new Set<string>(AWARD_TYPES);
  // Only a vote in the other built-in pool is stale. Custom-category votes stay valid on their own.
  return {
    myVote: vote ? { ...vote, onBallot: active.includes(vote.nomineeMembershipId) } : null,
    myVotes: rows.map((row) => ({
      nomineeMembershipId: row.nomineeMembershipId,
      category: row.category,
      updatedAt: row.updatedAt,
      onBallot: active.includes(row.nomineeMembershipId),
    })),
    otherCategoryVote:
      builtIn.has(category) &&
      rows.some((row) => builtIn.has(row.category) && row.category !== category),
  };
};

const currentStatus = async (open: RewardCycle, me: string, input: Participant) => {
  const category = voteCategoryFor(input.permissions);
  const [myNominations, active] = await Promise.all([
    prisma.rewardNomination.count({
      where: { cycleId: open.id, nominatorMembershipId: me, status: "active" },
    }),
    activeNomineeIds(prisma, input.entityId, open.id),
  ]);
  const { myVote, otherCategoryVote } = await myVoteIn(open.id, me, category, active);
  const people = await loadPeople(
    prisma,
    input.entityId,
    myVote ? [myVote.nomineeMembershipId] : [],
  );
  return {
    cycle: open,
    myNominations,
    nomineeCount: active.length,
    voteCategory: category,
    myVote: myVote
      ? {
          category: myVote.category,
          nominee: people.get(myVote.nomineeMembershipId) ?? null,
          onBallot: myVote.onBallot,
        }
      : null,
    otherCategoryVote,
  };
};

export const myDashboard = async (input: Participant & { year: number; now?: Date }) => {
  const now = input.now ?? new Date();
  await promoteDueCycles(input.entityId, now);
  const standing = await loadStanding(prisma, input.entityId, input.membershipId);
  const eligible = isEligibleMember(standing, input.entityId);
  const me = input.membershipId ?? "";
  const open = await findOpenCycle(prisma, input.entityId);

  const current = open ? await currentStatus(open, me, input) : null;

  const cycleWhere = { entityId: input.entityId, ...yearRange(input.year) };
  const [years, announced, nominations, awards, received] = await Promise.all([
    prisma.rewardCycle.findMany({
      where: { entityId: input.entityId },
      select: { periodYear: true },
      distinct: ["periodYear"],
    }),
    prisma.rewardCycle.findMany({
      where: { ...cycleWhere, phase: "announced" },
      orderBy: [{ periodMonth: "desc" }],
      include: { winners: { orderBy: { createdAt: "asc" } } },
    }),
    prisma.rewardNomination.findMany({
      where: { entityId: input.entityId, nominatorMembershipId: me, cycle: yearRange(input.year) },
      orderBy: { createdAt: "desc" },
      include: { cycle: true },
    }),
    prisma.rewardWinner.findMany({
      where: { entityId: input.entityId, membershipId: me, cycle: yearRange(input.year) },
      orderBy: { announcedAt: "desc" },
      include: { cycle: true },
    }),
    // Citations about me are shown once the month is announced, so they can't sway votes.
    prisma.rewardNomination.findMany({
      where: {
        entityId: input.entityId,
        nomineeMembershipId: me,
        status: "active",
        cycle: { ...yearRange(input.year), phase: "announced" },
      },
      orderBy: { createdAt: "desc" },
      include: { cycle: true },
    }),
  ]);
  const people = await loadPeople(prisma, input.entityId, [
    ...announced.flatMap((cycle) => cycle.winners.map((row) => row.membershipId)),
    ...nominations.map((row) => row.nomineeMembershipId),
    ...received.map((row) => row.nominatorMembershipId),
  ]);
  const yearSet = new Set([...years.map((row) => row.periodYear), input.year]);
  const thisYear = (await currentPeriod(input.entityId, now)).year;
  yearSet.add(thisYear);

  return {
    eligible,
    current,
    categories: await listAwardCategories(input.entityId),
    years: [...yearSet].toSorted((a, b) => b - a),
    year: input.year,
    winners: announced.map((cycle) => ({
      cycle,
      winners: cycle.winners.map((row) => ({
        ...row,
        person: people.get(row.membershipId) ?? null,
      })),
    })),
    nominations: nominations.map((row) => ({
      ...row,
      nominee: people.get(row.nomineeMembershipId) ?? null,
    })),
    awards,
    received: received.map((row) => ({
      ...row,
      nominator: people.get(row.nominatorMembershipId) ?? null,
    })),
  };
};

/** Latest announcement for the dashboard card, plus the viewer's own award in it. */
export const latestHighlights = async (entityId: string, membershipId: string | null) => {
  const cycle = await prisma.rewardCycle.findFirst({
    where: { entityId, phase: "announced", endedWithoutWinners: false },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
    include: { winners: { orderBy: { createdAt: "asc" } } },
  });
  if (!cycle) return null;
  const people = await loadPeople(
    prisma,
    entityId,
    cycle.winners.map((row) => row.membershipId),
  );
  const categories = await listAwardCategories(entityId);
  return {
    cycle,
    winners: cycle.winners.map((row) => ({ ...row, person: people.get(row.membershipId) ?? null })),
    myAwards: cycle.winners
      .filter((row) => membershipId && row.membershipId === membershipId)
      .map((row) => row.awardType),
    categoryLabels: Object.fromEntries(categories.map(({ key, label }) => [key, label])),
  };
};

/** Colleagues I can nominate this month, flagged when I already nominated them. */
export const nominationCandidates = async (input: Participant & { now?: Date }) => {
  const now = input.now ?? new Date();
  await promoteDueCycles(input.entityId, now);
  await requireParticipant(prisma, input);
  const open = await findOpenCycle(prisma, input.entityId);
  const [members, mine] = await Promise.all([
    prisma.membership.findMany({
      where: { ...eligibleMemberWhere(input.entityId), id: { not: input.membershipId! } },
      select: personSelect,
    }),
    open
      ? prisma.rewardNomination.findMany({
          where: {
            cycleId: open.id,
            nominatorMembershipId: input.membershipId!,
            status: "active",
          },
          select: { nomineeMembershipId: true },
        })
      : Promise.resolve([]),
  ]);
  const already = new Set(mine.map((row) => row.nomineeMembershipId));
  return members
    .map((row) => ({ ...toPerson(row), alreadyNominated: already.has(row.id) }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
};

const ALREADY_NOMINATED =
  "You already nominated this colleague this month. Edit that nomination instead.";

export const createNomination = async (
  input: Participant & { nomineeMembershipId: string; citation: string; now?: Date },
) => {
  const now = input.now ?? new Date();
  const citation = checkCitation(input.citation);
  if (!citation.ok) throw badRequest(citation.message);
  return cycleTransaction(async (tx) => {
    const cycle = await openCycleOrThrow(tx, input.entityId, now);
    if (phaseOf(cycle) !== "nomination") throw conflict(REWARD_MESSAGES.nominationsClosed);
    const [nominator, nominee] = await Promise.all([
      loadStanding(tx, input.entityId, input.membershipId),
      loadStanding(tx, input.entityId, input.nomineeMembershipId),
    ]);
    const eligible = checkNomination({ entityId: input.entityId, nominator, nominee });
    if (!eligible.ok) throw badRequest(eligible.message);
    const key = {
      cycleId_nomineeMembershipId_nominatorMembershipId: {
        cycleId: cycle.id,
        nomineeMembershipId: input.nomineeMembershipId,
        nominatorMembershipId: input.membershipId!,
      },
    };
    const existing = await tx.rewardNomination.findUnique({ where: key });
    if (existing?.status === "active") throw conflict(ALREADY_NOMINATED);
    // A withdrawn or removed nomination can be made again while nominations are open.
    const row = existing
      ? await tx.rewardNomination.update({
          where: { id: existing.id },
          data: {
            citation: citation.text,
            status: "active",
            removedAt: null,
            removedByMembershipId: null,
            removalReason: null,
          },
        })
      : await tx.rewardNomination.create({
          data: {
            cycleId: cycle.id,
            entityId: input.entityId,
            nomineeMembershipId: input.nomineeMembershipId,
            nominatorMembershipId: input.membershipId!,
            citation: citation.text,
            status: "active",
          },
        });
    return { ...row, cycle };
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw conflict(ALREADY_NOMINATED);
    }
    throw error;
  });
};

const ownActiveNomination = async (
  tx: Tx,
  input: Participant & { nominationId: string },
  now: Date,
) => {
  const found = await tx.rewardNomination.findFirst({
    where: {
      id: input.nominationId,
      entityId: input.entityId,
      nominatorMembershipId: input.membershipId ?? "",
    },
    select: { cycleId: true },
  });
  if (!found) throw notFound(REWARD_MESSAGES.nominationNotFound);
  const cycle = await lockCycle(tx, input.entityId, found.cycleId, now);
  if (phaseOf(cycle) !== "nomination") throw conflict(REWARD_MESSAGES.nominationsClosed);
  const row = await tx.rewardNomination.findUniqueOrThrow({ where: { id: input.nominationId } });
  if (row.status !== "active") {
    throw conflict(
      row.status === "removed"
        ? "HR removed this nomination. You can nominate this colleague again."
        : "This nomination was withdrawn.",
    );
  }
  return { cycle, row };
};

export const editNomination = async (
  input: Participant & { nominationId: string; citation: string; now?: Date },
) => {
  const now = input.now ?? new Date();
  const citation = checkCitation(input.citation);
  if (!citation.ok) throw badRequest(citation.message);
  return cycleTransaction(async (tx) => {
    await requireParticipant(tx, input);
    const { cycle, row } = await ownActiveNomination(tx, input, now);
    const updated = await tx.rewardNomination.update({
      where: { id: row.id },
      data: { citation: citation.text },
    });
    return { ...updated, cycle };
  });
};

export const withdrawNomination = async (
  input: Participant & { nominationId: string; now?: Date },
) => {
  const now = input.now ?? new Date();
  return cycleTransaction(async (tx) => {
    await requireParticipant(tx, input);
    const { cycle, row } = await ownActiveNomination(tx, input, now);
    const updated = await tx.rewardNomination.update({
      where: { id: row.id },
      data: { status: "withdrawn" },
    });
    await afterNominationLeft(tx, cycle.id, row.nomineeMembershipId);
    return { ...updated, cycle };
  });
};

/** Voting ballot: nominees with their group citations only. No counts, no nominators. */
export const myBallot = async (input: Participant & { category?: string; now?: Date }) => {
  const now = input.now ?? new Date();
  await promoteDueCycles(input.entityId, now);
  const open = await findOpenCycle(prisma, input.entityId);
  const customCategories = (await listAwardCategories(input.entityId)).filter(
    (row) => !row.builtIn,
  );
  const defaultCategory = voteCategoryFor(input.permissions);
  const requested = input.category?.trim();
  const category =
    requested && requested === defaultCategory
      ? requested
      : requested && customCategories.some((row) => row.key === requested)
        ? requested
        : defaultCategory;
  if (!open || open.phase !== "voting") {
    return {
      cycle: open,
      category,
      defaultCategory,
      categories: customCategories,
      nominees: [],
      myVote: null,
      myVotes: [],
      otherCategoryVote: false,
    };
  }
  const active = await activeNomineeIds(prisma, input.entityId, open.id);
  const [citations, mine, people] = await Promise.all([
    prisma.rewardGroupCitation.findMany({
      where: { cycleId: open.id, nomineeMembershipId: { in: active } },
    }),
    myVoteIn(open.id, input.membershipId ?? "", category, active),
    loadPeople(prisma, input.entityId, active),
  ]);
  const citationByNominee = new Map(citations.map((row) => [row.nomineeMembershipId, row.text]));
  return {
    cycle: open,
    category,
    defaultCategory,
    categories: customCategories,
    nominees: active
      .map((id) => ({
        person: people.get(id) ?? null,
        membershipId: id,
        citation: citationByNominee.get(id) ?? "",
        isSelf: id === input.membershipId,
      }))
      .toSorted((a, b) => (a.person?.name ?? "").localeCompare(b.person?.name ?? "")),
    myVote: mine.myVote,
    myVotes: mine.myVotes,
    otherCategoryVote: mine.otherCategoryVote,
  };
};

/** Save one vote in the current built-in award or any custom award. */
export const castVote = async (
  input: Participant & { nomineeMembershipId: string; category?: string; now?: Date },
) => {
  const now = input.now ?? new Date();
  return cycleTransaction(async (tx) => {
    const cycle = await openCycleOrThrow(tx, input.entityId, now);
    if (phaseOf(cycle) !== "voting") throw conflict(REWARD_MESSAGES.votingClosed);
    const voter = await loadStanding(tx, input.entityId, input.membershipId);
    const active = await activeNomineeIds(tx, input.entityId, cycle.id);
    const allowed = checkVote({
      entityId: input.entityId,
      voter,
      nomineeId: input.nomineeMembershipId,
      activeNomineeIds: new Set(active),
    });
    if (!allowed.ok) throw badRequest(allowed.message);
    const requestedCategory = input.category?.trim();
    const custom =
      requestedCategory && !(AWARD_TYPES as readonly string[]).includes(requestedCategory)
        ? await tx.rewardAwardCategory.findFirst({
            where: { entityId: input.entityId, key: requestedCategory },
          })
        : null;
    if (
      requestedCategory &&
      !(AWARD_TYPES as readonly string[]).includes(requestedCategory) &&
      !custom
    )
      throw badRequest("Choose a valid award category.");
    const category = custom ? custom.key : voteCategoryFor(input.permissions);
    if (!custom && requestedCategory && requestedCategory !== category)
      throw forbidden("You cannot vote in that award category.");
    // Built-in ballots retain their separate eligibility pools. Custom categories are open to every eligible member.
    if (!custom)
      await tx.rewardVote.deleteMany({
        where: {
          cycleId: cycle.id,
          voterMembershipId: voter!.id,
          category: { in: [...AWARD_TYPES].filter((item) => item !== category) },
        },
      });
    const vote = await tx.rewardVote.upsert({
      where: {
        cycleId_voterMembershipId_category: {
          cycleId: cycle.id,
          voterMembershipId: voter!.id,
          category,
        },
      },
      create: {
        cycleId: cycle.id,
        entityId: input.entityId,
        voterMembershipId: voter!.id,
        nomineeMembershipId: input.nomineeMembershipId,
        category,
      },
      update: { nomineeMembershipId: input.nomineeMembershipId },
    });
    return { cycle, vote };
  });
};

/** Validate and submit selections for every eligible award category in one transaction. */
export const submitBallot = async (
  input: Participant & {
    votes: Array<{ category: string; nomineeMembershipId: string }>;
    now?: Date;
  },
) => {
  const now = input.now ?? new Date();
  return cycleTransaction(async (tx) => {
    const cycle = await openCycleOrThrow(tx, input.entityId, now);
    if (phaseOf(cycle) !== "voting") throw conflict(REWARD_MESSAGES.votingClosed);
    const voter = await loadStanding(tx, input.entityId, input.membershipId);
    const active = await activeNomineeIds(tx, input.entityId, cycle.id);
    const activeSet = new Set(active);
    const customCategories = (await listAwardCategories(input.entityId)).filter(
      (row) => !row.builtIn,
    );
    const defaultCategory = voteCategoryFor(input.permissions);
    const eligibleCategories = [
      { key: defaultCategory, label: AWARD_LABELS[defaultCategory] },
      ...customCategories.map((row) => ({ key: row.key, label: row.label })),
    ];
    const eligibleKeys = new Set<string>(eligibleCategories.map((row) => row.key));
    const seen = new Set<string>();
    const byCategory = new Map<string, string>();
    for (const item of input.votes) {
      const category = item.category.trim();
      if (!eligibleKeys.has(category)) {
        throw forbidden("You cannot vote in that award category.");
      }
      if (seen.has(category)) {
        throw badRequest("Choose one nominee per award category.");
      }
      seen.add(category);
      const allowed = checkVote({
        entityId: input.entityId,
        voter,
        nomineeId: item.nomineeMembershipId,
        activeNomineeIds: activeSet,
      });
      if (!allowed.ok) throw badRequest(allowed.message);
      byCategory.set(category, item.nomineeMembershipId);
    }
    const missing = eligibleCategories.filter((row) => !byCategory.has(row.key));
    if (missing.length) {
      throw badRequest(`Choose a nominee for: ${missing.map((row) => row.label).join(", ")}.`);
    }
    await tx.rewardVote.deleteMany({
      where: {
        cycleId: cycle.id,
        voterMembershipId: voter!.id,
        category: { in: [...AWARD_TYPES].filter((item) => item !== defaultCategory) },
      },
    });
    const saved = await Promise.all(
      eligibleCategories.map((row) => {
        const nomineeMembershipId = byCategory.get(row.key)!;
        return tx.rewardVote.upsert({
          where: {
            cycleId_voterMembershipId_category: {
              cycleId: cycle.id,
              voterMembershipId: voter!.id,
              category: row.key,
            },
          },
          create: {
            cycleId: cycle.id,
            entityId: input.entityId,
            voterMembershipId: voter!.id,
            nomineeMembershipId,
            category: row.key,
          },
          update: { nomineeMembershipId },
        });
      }),
    );
    return { cycle, votes: saved };
  });
};

export const removeVote = async (input: Participant & { category?: string; now?: Date }) => {
  const now = input.now ?? new Date();
  return cycleTransaction(async (tx) => {
    const cycle = await openCycleOrThrow(tx, input.entityId, now);
    if (phaseOf(cycle) !== "voting") throw conflict(REWARD_MESSAGES.votingClosed);
    await requireParticipant(tx, input);
    const category = input.category?.trim();
    await tx.rewardVote.deleteMany({
      where: {
        cycleId: cycle.id,
        voterMembershipId: input.membershipId!,
        ...(category ? { category } : { category: { in: [...AWARD_TYPES] } }),
      },
    });
    return { cycle };
  });
};
