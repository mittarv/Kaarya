import type {
  RewardCycle,
  RewardGroupCitation,
  RewardNomination,
  RewardVote,
  RewardWinner,
} from "../../generated/prisma/client.js";
import type {
  cycleDetail,
  latestHighlights,
  myBallot,
  myDashboard,
  nominationCandidates,
  RewardPerson,
  results,
} from "./reward-cycle.service.js";
import { cycleLabel } from "./reward-cycle.service.js";

type ServiceResult<T extends (...args: never[]) => unknown> = Awaited<ReturnType<T>>;

const iso = (value: Date | null | undefined) => (value ? value.toISOString() : null);

export const serializePerson = (person: RewardPerson | null) =>
  person
    ? {
        id: person.id,
        name: person.name,
        avatarUrl: person.avatarUrl,
        designation: person.designation,
        department: person.department,
      }
    : null;

export const serializeAwardCategory = (row: {
  key: string;
  label: string;
  description: string;
  builtIn: boolean;
}) => ({
  key: row.key,
  label: row.label,
  description: row.description,
  builtIn: row.builtIn,
});

export const serializeCycle = (cycle: RewardCycle) => ({
  id: cycle.id,
  periodYear: cycle.periodYear,
  periodMonth: cycle.periodMonth,
  label: cycleLabel(cycle),
  phase: cycle.phase,
  nominationOpenedAt: iso(cycle.nominationOpenedAt),
  nominationClosesAt: iso(cycle.nominationClosesAt),
  nominationClosedAt: iso(cycle.nominationClosedAt),
  votingOpenedAt: iso(cycle.votingOpenedAt),
  votingClosesAt: iso(cycle.votingClosesAt),
  votingClosedAt: iso(cycle.votingClosedAt),
  announcedAt: iso(cycle.announcedAt),
  endedWithoutWinners: cycle.endedWithoutWinners,
  createdAt: iso(cycle.createdAt),
});

const serializeWinner = (row: RewardWinner & { person?: RewardPerson | null }) => ({
  id: row.id,
  awardType: row.awardType,
  membershipId: row.membershipId,
  person: serializePerson(row.person ?? null),
  citation: row.finalCitation,
  voteCount: row.voteCount,
  announcedAt: iso(row.announcedAt),
});

/* ------------------------------------------------------------------- admin */

export const serializeCycleList = (data: {
  current: { year: number; month: number };
  cycles: Array<{
    cycle: RewardCycle;
    nominations: number;
    nominees: number;
    votes: number;
    winners: number;
  }>;
}) => ({
  currentPeriod: data.current,
  cycles: data.cycles.map((row) => ({
    ...serializeCycle(row.cycle),
    counts: {
      nominations: row.nominations,
      nominees: row.nominees,
      votes: row.votes,
      winners: row.winners,
    },
  })),
});

const serializeAdminNomination = (
  row: RewardNomination & { nominator: RewardPerson | null; removedBy: RewardPerson | null },
) => ({
  id: row.id,
  status: row.status,
  citation: row.citation,
  nominator: serializePerson(row.nominator),
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
  removedAt: iso(row.removedAt),
  removalReason: row.removalReason,
  removedBy: serializePerson(row.removedBy),
});

const serializeGroupCitation = (row: RewardGroupCitation | null) =>
  row ? { text: row.text, updatedAt: iso(row.updatedAt) } : null;

export const serializeCycleDetail = (data: ServiceResult<typeof cycleDetail>) => ({
  cycle: serializeCycle(data.cycle),
  nominees: data.nominees.map((nominee) => ({
    membershipId: nominee.membershipId,
    person: serializePerson(nominee.person),
    onBallot: nominee.onBallot,
    activeNominations: nominee.activeNominations,
    nominations: nominee.nominations.map(serializeAdminNomination),
    groupCitation: serializeGroupCitation(nominee.groupCitation),
    groupCitationStale: nominee.groupCitationStale,
    votes: nominee.votes,
  })),
  readiness: data.readiness,
  categories: data.categories.map(serializeAwardCategory),
  voters: data.voters,
  eligibleByCategory: data.eligibleByCategory,
  winners: data.winners.map(serializeWinner),
});

export const serializeResults = (data: ServiceResult<typeof results>) => ({
  cycle: serializeCycle(data.cycle),
  nomineeCount: data.nomineeCount,
  awards: data.awards.map((award) => ({
    award: award.award,
    label: award.label,
    tally: award.tally.map((row) => ({
      membershipId: row.membershipId,
      votes: row.votes,
      person: serializePerson(row.person),
      left: row.left,
    })),
    topVotes: award.topVotes,
    leaderIds: award.leaderIds,
    tied: award.tied,
    suggested: award.suggested,
    winners: award.winners.map(serializeWinner),
  })),
});

/* ---------------------------------------------------------------- employee */

const cycleRef = (cycle: RewardCycle) => ({
  id: cycle.id,
  label: cycleLabel(cycle),
  periodYear: cycle.periodYear,
  periodMonth: cycle.periodMonth,
  phase: cycle.phase,
});

export const serializeMyDashboard = (data: ServiceResult<typeof myDashboard>) => ({
  eligible: data.eligible,
  current: data.current
    ? {
        cycle: serializeCycle(data.current.cycle),
        myNominations: data.current.myNominations,
        nomineeCount: data.current.nomineeCount,
        voteCategory: data.current.voteCategory,
        myVote: data.current.myVote
          ? {
              category: data.current.myVote.category,
              nominee: serializePerson(data.current.myVote.nominee),
              onBallot: data.current.myVote.onBallot,
            }
          : null,
        otherCategoryVote: data.current.otherCategoryVote,
      }
    : null,
  categories: data.categories.map(serializeAwardCategory),
  years: data.years,
  year: data.year,
  winners: data.winners.map((row) => ({
    cycle: cycleRef(row.cycle),
    announcedAt: iso(row.cycle.announcedAt),
    endedWithoutWinners: row.cycle.endedWithoutWinners,
    winners: row.winners.map(serializeWinner),
  })),
  nominations: data.nominations.map((row) => ({
    id: row.id,
    cycle: cycleRef(row.cycle),
    nominee: serializePerson(row.nominee),
    citation: row.citation,
    status: row.status,
    removalReason: row.status === "removed" ? row.removalReason : null,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    editable: row.status === "active" && row.cycle.phase === "nomination",
  })),
  awards: data.awards.map((row) => ({
    id: row.id,
    cycle: cycleRef(row.cycle),
    awardType: row.awardType,
    citation: row.finalCitation,
    voteCount: row.voteCount,
    announcedAt: iso(row.announcedAt),
  })),
  received: data.received.map((row) => ({
    id: row.id,
    cycle: cycleRef(row.cycle),
    nominator: serializePerson(row.nominator),
    citation: row.citation,
    createdAt: iso(row.createdAt),
  })),
});

export const serializeHighlights = (data: ServiceResult<typeof latestHighlights>) =>
  data
    ? {
        cycle: cycleRef(data.cycle),
        announcedAt: iso(data.cycle.announcedAt),
        winners: data.winners.map(serializeWinner),
        myAwards: data.myAwards,
        categoryLabels: data.categoryLabels,
      }
    : null;

export const serializeCandidates = (rows: ServiceResult<typeof nominationCandidates>) =>
  rows.map((row) => ({ ...serializePerson(row)!, alreadyNominated: row.alreadyNominated }));

export const serializeMyNomination = (row: RewardNomination & { cycle: RewardCycle }) => ({
  id: row.id,
  cycle: cycleRef(row.cycle),
  nomineeMembershipId: row.nomineeMembershipId,
  citation: row.citation,
  status: row.status,
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
});

export const serializeBallot = (data: ServiceResult<typeof myBallot>) => ({
  cycle: data.cycle ? serializeCycle(data.cycle) : null,
  category: data.category,
  defaultCategory: data.defaultCategory,
  categories: data.categories.map(serializeAwardCategory),
  nominees: data.nominees.map((row) => ({
    membershipId: row.membershipId,
    person: serializePerson(row.person),
    citation: row.citation,
    isSelf: row.isSelf,
  })),
  myVote: data.myVote
    ? {
        nomineeMembershipId: data.myVote.nomineeMembershipId,
        category: data.myVote.category,
        updatedAt: iso(data.myVote.updatedAt),
        onBallot: data.myVote.onBallot,
      }
    : null,
  myVotes: data.myVotes.map((row) => ({
    nomineeMembershipId: row.nomineeMembershipId,
    category: row.category,
    updatedAt: iso(row.updatedAt),
    onBallot: row.onBallot,
  })),
  otherCategoryVote: data.otherCategoryVote,
});

export const serializeVoteResult = (data: {
  cycle: RewardCycle;
  vote: Pick<RewardVote, "nomineeMembershipId" | "category"> | null;
}) => ({
  cycle: serializeCycle(data.cycle),
  myVote: data.vote
    ? { nomineeMembershipId: data.vote.nomineeMembershipId, category: data.vote.category }
    : null,
});

export const serializeBallotSubmitResult = (data: {
  cycle: RewardCycle;
  votes: Array<Pick<RewardVote, "nomineeMembershipId" | "category">>;
}) => ({
  cycle: serializeCycle(data.cycle),
  myVotes: data.votes.map((vote) => ({
    nomineeMembershipId: vote.nomineeMembershipId,
    category: vote.category,
  })),
});

export const serializeSavedGroupCitation = (row: RewardGroupCitation) => ({
  nomineeMembershipId: row.nomineeMembershipId,
  text: row.text,
  updatedAt: iso(row.updatedAt),
});

export const serializeNominationRemoval = (data: {
  cycle: RewardCycle;
  effect: { groupCitationCleared: boolean; stillNominated: boolean };
}) => ({
  cycle: serializeCycle(data.cycle),
  groupCitationCleared: data.effect.groupCitationCleared,
  stillNominated: data.effect.stillNominated,
});
