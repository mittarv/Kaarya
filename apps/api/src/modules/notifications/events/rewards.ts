import type { RewardCycle, RewardNomination } from "../../../generated/prisma/client.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../../lib/employee-offboard.js";
import {
  loadMemberRecipient,
  resolvePermissionHolders,
  type NotificationRecipient,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import {
  AWARD_LABELS,
  AWARD_TYPES,
  periodLabel,
  type AwardType,
  type WinnerSelection,
} from "../../rewards/reward-cycle.rules.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { withNote } from "./format.js";

const REWARDS_LINK = "rewards";

/** Deep link to a tab of the employee page, opened on the cycle's year. */
const yearLink = (cycle: Pick<RewardCycle, "periodYear">, tab: "nominations" | "awards") =>
  `${REWARDS_LINK}?tab=${tab}&year=${cycle.periodYear}`;

const label = (cycle: Pick<RewardCycle, "periodYear" | "periodMonth">) =>
  periodLabel({ year: cycle.periodYear, month: cycle.periodMonth });

/** "21 Oct, 18:00 IST" on the entity's wall clock. */
const closingLabel = async (organizationId: string, value: Date | null) => {
  if (!value) return null;
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { timezone: true },
  });
  const format = (timeZone: string) =>
    value.toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
      timeZoneName: "short",
    });
  try {
    return format(org?.timezone || "Asia/Kolkata");
  } catch {
    return format("Asia/Kolkata");
  }
};

/** Every employed, active member of the entity. */
const everyone = async (organizationId: string): Promise<NotificationRecipient[]> => {
  const rows = await prisma.membership.findMany({
    where: {
      organizationId,
      isEmployed: true,
      employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
    },
    select: { id: true, user: { select: { email: true, firstName: true } } },
  });
  return rows.map((row) => ({
    membershipId: row.id,
    email: row.user?.email || null,
    firstName: row.user?.firstName || "there",
    reason: "audience",
    permissions: [],
  }));
};

const names = async (organizationId: string, ids: string[]) => {
  const rows = await prisma.membership.findMany({
    where: { organizationId, id: { in: ids } },
    select: { id: true, user: { select: { firstName: true, lastName: true } } },
  });
  return new Map(
    rows.map((row) => [
      row.id,
      `${row.user.firstName ?? ""} ${row.user.lastName ?? ""}`.trim() || "A colleague",
    ]),
  );
};

const joinNames = (values: string[]) =>
  values.length <= 1
    ? (values[0] ?? "")
    : `${values.slice(0, -1).join(", ")} and ${values[values.length - 1]}`;

/** Nominations are open: everyone hears about it, by email too. */
export const notifyNominationsOpen = (cycle: RewardCycle, actorMembershipId: string | null) =>
  notifyAfter("rewards.nominations_open", async () => {
    const closes = await closingLabel(cycle.entityId, cycle.nominationClosesAt);
    await notifySafely({
      organizationId: cycle.entityId,
      type: "rewards.nominations_open",
      eventKey: `rewards.nominations_open:${cycle.id}:${cycle.nominationOpenedAt.getTime()}`,
      actorMembershipId,
      entityType: "reward_cycle",
      entityId: cycle.id,
      linkPath: REWARDS_LINK,
      recipients: await everyone(cycle.entityId),
      email: () => true,
      content: () => ({
        title: `Nominations started for ${label(cycle)}`,
        body: `Nominate a peer who went above and beyond and deserves recognition.${closes ? ` Nominations close ${closes}.` : ""}`,
        ctaLabel: "Nominate a colleague",
      }),
    });
  });

/** Nominations went back open. In-app only: everyone already had the first email. */
export const notifyNominationsReopened = (cycle: RewardCycle, actorMembershipId: string | null) =>
  notifyAfter("rewards.nominations_reopened", async () => {
    const closes = await closingLabel(cycle.entityId, cycle.nominationClosesAt);
    await notifySafely({
      organizationId: cycle.entityId,
      type: "rewards.nominations_reopened",
      eventKey: `rewards.nominations_reopened:${cycle.id}:${cycle.updatedAt.getTime()}`,
      actorMembershipId,
      entityType: "reward_cycle",
      entityId: cycle.id,
      linkPath: REWARDS_LINK,
      recipients: await everyone(cycle.entityId),
      email: () => false,
      content: () => ({
        title: closes
          ? `Nominations reopened until ${closes}`
          : `Nominations reopened for ${label(cycle)}`,
        body: `HR reopened nominations for ${label(cycle)}. You can nominate a colleague or edit your nominations.`,
        ctaLabel: "Nominate a colleague",
      }),
    });
  });

/** Voting went back open after closing. In-app only. */
export const notifyVotingReopened = (cycle: RewardCycle, actorMembershipId: string | null) =>
  notifyAfter("rewards.voting_reopened", async () => {
    const closes = await closingLabel(cycle.entityId, cycle.votingClosesAt);
    await notifySafely({
      organizationId: cycle.entityId,
      type: "rewards.voting_reopened",
      eventKey: `rewards.voting_reopened:${cycle.id}:${cycle.updatedAt.getTime()}`,
      actorMembershipId,
      entityType: "reward_cycle",
      entityId: cycle.id,
      linkPath: REWARDS_LINK,
      recipients: await everyone(cycle.entityId),
      email: () => false,
      content: () => ({
        title: closes ? `Voting reopened until ${closes}` : `Voting reopened for ${label(cycle)}`,
        body: `HR reopened voting for ${label(cycle)}. You can cast or change your vote.`,
        ctaLabel: "Vote now",
      }),
    });
  });

/** Voters whose pick left the ballot while voting was shut. */
export const notifyVotesDropped = (
  cycle: RewardCycle,
  voterIds: readonly string[],
  actorMembershipId: string | null,
) =>
  notifyAfter("rewards.vote_dropped", async () => {
    if (!voterIds.length) return;
    const wanted = new Set(voterIds);
    await notifySafely({
      organizationId: cycle.entityId,
      type: "rewards.vote_dropped",
      eventKey: `rewards.vote_dropped:${cycle.id}:${cycle.updatedAt.getTime()}`,
      actorMembershipId,
      entityType: "reward_cycle",
      entityId: cycle.id,
      linkPath: REWARDS_LINK,
      recipients: (await everyone(cycle.entityId)).filter((row) => wanted.has(row.membershipId)),
      email: () => false,
      content: () => ({
        title: "Your vote no longer counts. Pick again.",
        body: `The person you voted for is no longer on the ${label(cycle)} ballot. Choose someone else before voting closes.`,
        ctaLabel: "Vote again",
      }),
    });
  });

/** Voting has been opened for this cycle before, so people already had the email. */
const votingOpenedBefore = async (cycle: RewardCycle) =>
  Boolean(
    await prisma.notification.findFirst({
      where: {
        organizationId: cycle.entityId,
        type: "rewards.voting_open",
        entityType: "reward_cycle",
        entityId: cycle.id,
      },
      select: { id: true },
    }),
  );

/**
 * Voting is open. Leadership pickers get their own message, since their pick is different.
 * The email goes out only the first time; a later opening is in-app only.
 */
export const notifyVotingOpen = (cycle: RewardCycle, actorMembershipId: string | null) =>
  notifyAfter("rewards.voting_open", async () => {
    const [members, pickers, repeat] = await Promise.all([
      everyone(cycle.entityId),
      resolvePermissionHolders(prisma, {
        organizationId: cycle.entityId,
        permissions: ["rewards.leadership_pick"],
      }),
      votingOpenedBefore(cycle),
    ]);
    const pickerIds = new Set(
      pickers
        .filter((row) => row.permissions.includes("rewards.leadership_pick"))
        .map((row) => row.membershipId),
    );
    const closes = await closingLabel(cycle.entityId, cycle.votingClosesAt);
    const until = closes ? ` Voting closes ${closes}.` : "";
    await notifySafely({
      organizationId: cycle.entityId,
      type: "rewards.voting_open",
      eventKey: `rewards.voting_open:${cycle.id}:${cycle.votingOpenedAt?.getTime() ?? 0}`,
      actorMembershipId,
      entityType: "reward_cycle",
      entityId: cycle.id,
      linkPath: REWARDS_LINK,
      recipients: members,
      email: () => !repeat,
      content: (recipient) =>
        pickerIds.has(recipient.membershipId)
          ? {
              title: `Pick the Leadership Choice for ${label(cycle)}`,
              body: `Voting is open. Read the nominees' citations and make your Leadership Choice pick.${until}`,
              ctaLabel: "Make your pick",
            }
          : {
              title: `Voting is open for ${label(cycle)}`,
              body: `Read the nominees' citations and vote for this month's Employee's Choice.${until}`,
              ctaLabel: "Vote now",
            },
    });
  });

export const notifyNominationRemoved = (input: {
  cycle: RewardCycle;
  nomination: RewardNomination;
  nomineeName: string;
  actorMembershipId: string | null;
}) =>
  notifyAfter("rewards.nomination_removed", async () => {
    const nominator = await loadMemberRecipient(
      prisma,
      input.cycle.entityId,
      input.nomination.nominatorMembershipId,
    );
    if (!nominator) return;
    await notifySafely({
      organizationId: input.cycle.entityId,
      type: "rewards.nomination_removed",
      eventKey: `rewards.nomination_removed:${input.nomination.id}:${input.nomination.removedAt?.getTime() ?? 0}`,
      actorMembershipId: input.actorMembershipId,
      entityType: "reward_nomination",
      entityId: input.nomination.id,
      linkPath: yearLink(input.cycle, "nominations"),
      recipients: [nominator],
      // HR's reason stays in the app rather than being copied into an inbox.
      email: () => false,
      content: () => ({
        title: `Your citation for ${input.nomineeName} was removed`,
        body: withNote(
          `HR removed your ${label(input.cycle)} nomination. Please contact HR for more details.`,
          "Reason",
          input.nomination.removalReason,
        ),
        ctaLabel: "View my nominations",
      }),
    });
  });

/**
 * Winners announced. A first announcement tells everyone and congratulates each winner.
 * A correction congratulates people who were newly added and tells anyone taken off.
 */
export const notifyWinnersAnnounced = (input: {
  cycle: RewardCycle;
  winners: WinnerSelection;
  categoryLabels?: Readonly<Record<string, string>>;
  added: Array<{ awardType: AwardType; membershipId: string }>;
  removed: Array<{ awardType: AwardType; membershipId: string }>;
  correction: boolean;
  actorMembershipId: string | null;
}) =>
  notifyAfter("rewards.winners_announced", async () => {
    const labels = input.categoryLabels ?? AWARD_LABELS;
    const allIds = Object.values(input.winners).flat();
    const nameById = await names(input.cycle.entityId, allIds);
    const period = label(input.cycle);
    const stamp = Date.now();

    if (!input.correction) {
      const summary = Object.entries(input.winners)
        .filter(([, ids]) => ids.length)
        .map(
          ([award, ids]) =>
            `${joinNames(ids.map((id) => nameById.get(id) ?? "A colleague"))} won ${labels[award] ?? award}`,
        )
        .join(" and ");
      const winnerIds = new Set(allIds);
      const audience = (await everyone(input.cycle.entityId)).filter(
        (recipient) => !winnerIds.has(recipient.membershipId),
      );
      await notifySafely({
        organizationId: input.cycle.entityId,
        type: "rewards.winners_announced",
        eventKey: `rewards.winners_announced:${input.cycle.id}`,
        actorMembershipId: input.actorMembershipId,
        entityType: "reward_cycle",
        entityId: input.cycle.id,
        linkPath: `${REWARDS_LINK}?year=${input.cycle.periodYear}`,
        recipients: audience,
        email: () => false,
        content: () => ({
          title: `Rewards & Recognition winners for ${period}`,
          body: `${summary} for ${period}!`,
          ctaLabel: "See the winners",
        }),
      });
    }

    const byWinner = new Map<string, string[]>();
    for (const pick of input.added) {
      byWinner.set(pick.membershipId, [...(byWinner.get(pick.membershipId) ?? []), pick.awardType]);
    }
    for (const [membershipId, awards] of byWinner) {
      const recipient = await loadMemberRecipient(prisma, input.cycle.entityId, membershipId);
      if (!recipient) continue;
      const awardText = joinNames(awards.map((award) => labels[award] ?? award));
      await notifySafely({
        organizationId: input.cycle.entityId,
        type: "rewards.you_won",
        eventKey: `rewards.you_won:${input.cycle.id}:${awards.toSorted().join("+")}:${input.correction ? stamp : "first"}`,
        actorMembershipId: input.actorMembershipId,
        entityType: "reward_cycle",
        entityId: input.cycle.id,
        linkPath: yearLink(input.cycle, "awards"),
        recipients: [recipient],
        email: () => true,
        content: () => ({
          title: `Congrats on winning ${awardText} for ${period}!`,
          body: `You won the ${awardText} award for ${period}. Keep up the good work.`,
          ctaLabel: "See your award",
        }),
      });
    }

    const removedFrom = new Map<string, string[]>();
    for (const pick of input.removed) {
      removedFrom.set(pick.membershipId, [
        ...(removedFrom.get(pick.membershipId) ?? []),
        pick.awardType,
      ]);
    }
    for (const [membershipId, awards] of removedFrom) {
      const recipient = await loadMemberRecipient(prisma, input.cycle.entityId, membershipId);
      if (!recipient) continue;
      const awardText = joinNames(awards.map((award) => labels[award] ?? award));
      await notifySafely({
        organizationId: input.cycle.entityId,
        type: "rewards.win_withdrawn",
        eventKey: `rewards.win_withdrawn:${input.cycle.id}:${awards.toSorted().join("+")}:${stamp}`,
        actorMembershipId: input.actorMembershipId,
        entityType: "reward_cycle",
        entityId: input.cycle.id,
        linkPath: yearLink(input.cycle, "awards"),
        recipients: [recipient],
        email: () => false,
        content: () => ({
          title: `Correction to the ${period} winners`,
          body: `HR corrected the ${period} announcement and you are no longer listed for ${awardText}. Please contact HR for more details.`,
          ctaLabel: "See the winners",
        }),
      });
    }
  });
