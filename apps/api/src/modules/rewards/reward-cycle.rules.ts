import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";

export const REWARD_PHASES = ["nomination", "review", "voting", "closed", "announced"] as const;
export type RewardPhase = (typeof REWARD_PHASES)[number];

export const AWARD_TYPES = ["employee_choice", "leadership_choice"] as const;
export type AwardType = string;

export const AWARD_LABELS: Record<AwardType, string> = {
  employee_choice: "Employee's Choice",
  leadership_choice: "Leadership Choice",
};

export const NOMINATION_STATUSES = ["active", "withdrawn", "removed"] as const;
export type NominationStatus = (typeof NOMINATION_STATUSES)[number];

export const CITATION_MIN_WORDS = 25;
export const CITATION_MAX_WORDS = 400;
export const CITATION_MAX_CHARS = 4000;
export const GROUP_CITATION_MAX_WORDS = 600;
export const GROUP_CITATION_MAX_CHARS = 6000;
export const REMOVAL_REASON_MAX_CHARS = 500;
export const MAX_WINNERS_PER_AWARD = 5;
/** How far back HR may start a month that never ran. */
export const MAX_BACKFILL_MONTHS = 12;
/** Closing dates further out than this are almost certainly typos. */
export const MAX_PHASE_DAYS = 60;

export const OPEN_KEY = "open";
export const doneKey = (cycleId: string) => `done:${cycleId}`;

export const isRewardPhase = (value: string): value is RewardPhase =>
  (REWARD_PHASES as readonly string[]).includes(value);

export const isAwardType = (value: string): value is AwardType =>
  (AWARD_TYPES as readonly string[]).includes(value);

/* ------------------------------------------------------------------ periods */

export type Period = { year: number; month: number };

const DEFAULT_TIME_ZONE = "Asia/Kolkata";

const safeTimeZone = (timeZone: string | null | undefined) => {
  if (!timeZone) return DEFAULT_TIME_ZONE;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone }).resolvedOptions().timeZone;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
};

/** The calendar month `instant` falls in, read on the organization's wall clock. */
export const periodInTimeZone = (instant: Date, timeZone: string | null | undefined): Period => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTimeZone(timeZone),
    year: "numeric",
    month: "numeric",
  }).formatToParts(instant);
  const read = (type: "year" | "month") =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return { year: read("year"), month: read("month") };
};

export const periodIndex = (period: Period) => period.year * 12 + (period.month - 1);

export const comparePeriods = (a: Period, b: Period) => periodIndex(a) - periodIndex(b);

export const periodLabel = (period: Period) =>
  new Date(Date.UTC(period.year, period.month - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

export type PeriodCheck = { ok: true } | { ok: false; message: string };

/** HR may start the current month or a recent month; never a future one. */
export const checkStartPeriod = (period: Period, current: Period): PeriodCheck => {
  if (!Number.isInteger(period.year) || !Number.isInteger(period.month)) {
    return { ok: false, message: "Choose a valid month." };
  }
  if (period.month < 1 || period.month > 12) {
    return { ok: false, message: "Choose a valid month." };
  }
  const diff = periodIndex(current) - periodIndex(period);
  if (diff < 0) {
    return { ok: false, message: "You can't start a cycle for a future month." };
  }
  if (diff > MAX_BACKFILL_MONTHS) {
    return {
      ok: false,
      message: `You can only start a cycle for the last ${MAX_BACKFILL_MONTHS} months.`,
    };
  }
  return { ok: true };
};

/* ------------------------------------------------------------- closing dates */

export const checkClosingDate = (closesAt: Date, now: Date, label: string): PeriodCheck => {
  if (Number.isNaN(closesAt.getTime())) {
    return { ok: false, message: `Choose a valid ${label} closing date.` };
  }
  if (closesAt.getTime() <= now.getTime()) {
    return { ok: false, message: `The ${label} closing date must be in the future.` };
  }
  if (closesAt.getTime() - now.getTime() > MAX_PHASE_DAYS * 24 * 60 * 60 * 1000) {
    return {
      ok: false,
      message: `The ${label} closing date must be within ${MAX_PHASE_DAYS} days.`,
    };
  }
  return { ok: true };
};

export type CycleClock = {
  phase: RewardPhase;
  nominationClosesAt: Date;
  votingClosesAt: Date | null;
};

export type DuePromotion =
  { to: "review"; closedAt: Date } | { to: "closed"; closedAt: Date } | null;

/**
 * The automatic step a cycle owes once its closing date has passed. Review
 * never advances on its own: voting needs every group citation first.
 */
export const duePromotion = (cycle: CycleClock, now: Date): DuePromotion => {
  if (cycle.phase === "nomination" && cycle.nominationClosesAt.getTime() <= now.getTime()) {
    return { to: "review", closedAt: cycle.nominationClosesAt };
  }
  if (
    cycle.phase === "voting" &&
    cycle.votingClosesAt &&
    cycle.votingClosesAt.getTime() <= now.getTime()
  ) {
    return { to: "closed", closedAt: cycle.votingClosesAt };
  }
  return null;
};

/** The phase a reader should see right now, before the lazy promotion is saved. */
export const phaseAt = (cycle: CycleClock, now: Date): RewardPhase =>
  duePromotion(cycle, now)?.to ?? cycle.phase;

/* -------------------------------------------------------------- transitions */

export type CycleAction =
  | "close_nominations"
  | "open_voting"
  | "close_voting"
  | "reopen_nominations"
  | "reopen_voting"
  | "edit_nomination_deadline"
  | "edit_voting_deadline"
  | "announce"
  | "end_without_winners"
  | "correct_announcement"
  | "edit_group_citation"
  | "remove_nomination";

const ALLOWED_FROM: Record<CycleAction, readonly RewardPhase[]> = {
  close_nominations: ["nomination"],
  open_voting: ["review"],
  close_voting: ["voting"],
  reopen_nominations: ["review", "voting"],
  reopen_voting: ["closed"],
  edit_nomination_deadline: ["nomination"],
  edit_voting_deadline: ["voting"],
  announce: ["closed"],
  end_without_winners: ["review", "closed"],
  correct_announcement: ["announced"],
  edit_group_citation: ["nomination", "review"],
  remove_nomination: ["nomination", "review"],
};

const PHASE_NAMES: Record<RewardPhase, string> = {
  nomination: "nominations are open",
  review: "nominations are in review",
  voting: "voting is open",
  closed: "voting has closed",
  announced: "winners are announced",
};

export const canPerform = (action: CycleAction, phase: RewardPhase) =>
  ALLOWED_FROM[action].includes(phase);

/** Message for an action the current phase does not allow (usually a stale screen). */
export const phaseConflictMessage = (action: CycleAction, phase: RewardPhase) => {
  if (canPerform(action, phase)) return null;
  return `This can't be done while ${PHASE_NAMES[phase]}. Refresh to see the latest state.`;
};

/* ------------------------------------------------------------------- text */

export const normalizeText = (value: string) =>
  value
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export const countWords = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
};

export type TextCheck = { ok: true; text: string } | { ok: false; message: string };

export const checkCitation = (raw: string): TextCheck => {
  const text = normalizeText(raw);
  const words = countWords(text);
  if (words < CITATION_MIN_WORDS) {
    return {
      ok: false,
      message: `Write at least ${CITATION_MIN_WORDS} words (you have ${words}).`,
    };
  }
  if (words > CITATION_MAX_WORDS || text.length > CITATION_MAX_CHARS) {
    return { ok: false, message: `Keep the citation under ${CITATION_MAX_WORDS} words.` };
  }
  return { ok: true, text };
};

export const checkGroupCitation = (raw: string): TextCheck => {
  const text = normalizeText(raw);
  if (!countWords(text)) {
    return { ok: false, message: "Write the group citation before saving." };
  }
  if (countWords(text) > GROUP_CITATION_MAX_WORDS || text.length > GROUP_CITATION_MAX_CHARS) {
    return {
      ok: false,
      message: `Keep the group citation under ${GROUP_CITATION_MAX_WORDS} words.`,
    };
  }
  return { ok: true, text };
};

export const checkRemovalReason = (raw: string): TextCheck => {
  const text = normalizeText(raw);
  if (!text) return { ok: false, message: "Give a reason. The nominator will see it." };
  if (text.length > REMOVAL_REASON_MAX_CHARS) {
    return { ok: false, message: `Keep the reason under ${REMOVAL_REASON_MAX_CHARS} characters.` };
  }
  return { ok: true, text };
};

/* -------------------------------------------------------------- eligibility */

export type MemberStanding = {
  id: string;
  organizationId: string;
  isEmployed: boolean;
  employmentStatus: string;
};

/** Employed, not exited, and in this entity. Operator-only admins are not employees. */
export const isEligibleMember = (member: MemberStanding | null | undefined, entityId: string) =>
  Boolean(
    member &&
    member.organizationId === entityId &&
    member.isEmployed &&
    member.employmentStatus !== DEACTIVATED_EMPLOYMENT_STATUS,
  );

export type EligibilityCheck = { ok: true } | { ok: false; message: string };

export const checkNomination = (input: {
  entityId: string;
  nominator: MemberStanding | null;
  nominee: MemberStanding | null;
}): EligibilityCheck => {
  if (!isEligibleMember(input.nominator, input.entityId)) {
    return { ok: false, message: "Only current employees can nominate." };
  }
  if (!isEligibleMember(input.nominee, input.entityId)) {
    return { ok: false, message: "You can only nominate a current colleague in this entity." };
  }
  if (input.nominee!.id === input.nominator!.id) {
    return { ok: false, message: "You can't nominate yourself." };
  }
  return { ok: true };
};

export const checkVote = (input: {
  entityId: string;
  voter: MemberStanding | null;
  nomineeId: string;
  activeNomineeIds: ReadonlySet<string>;
}): EligibilityCheck => {
  if (!isEligibleMember(input.voter, input.entityId)) {
    return { ok: false, message: "Only current employees can vote." };
  }
  if (!input.activeNomineeIds.has(input.nomineeId)) {
    return { ok: false, message: "You can only vote for someone on this month's ballot." };
  }
  if (input.nomineeId === input.voter!.id) {
    return { ok: false, message: "You can't vote for yourself." };
  }
  return { ok: true };
};

/** Leadership pickers vote in the Leadership category instead of Employee's Choice. */
export const voteCategoryFor = (permissions: readonly string[]): AwardType =>
  permissions.includes("rewards.leadership_pick") ? "leadership_choice" : "employee_choice";

/* ------------------------------------------------------------- group citations */

/** When each nominee's group citation was last saved, and their newest active nomination. */
export type CitationFreshness = {
  citedAt: ReadonlyMap<string, Date>;
  nominatedAt: ReadonlyMap<string, Date>;
};

/** A group citation saved before the newest nomination may not reflect it. */
export const isCitationStale = (freshness: CitationFreshness, nomineeId: string) => {
  const cited = freshness.citedAt.get(nomineeId);
  const nominated = freshness.nominatedAt.get(nomineeId);
  return Boolean(cited && nominated && cited.getTime() < nominated.getTime());
};

export const groupCitationReadiness = (
  activeNomineeIds: readonly string[],
  freshness: CitationFreshness,
) => {
  const missing = activeNomineeIds.filter((id) => !freshness.citedAt.has(id));
  const stale = activeNomineeIds.filter((id) => isCitationStale(freshness, id));
  return {
    total: activeNomineeIds.length,
    ready: activeNomineeIds.length - missing.length - stale.length,
    missing,
    stale,
  };
};

export const checkOpenVoting = (
  activeNomineeIds: readonly string[],
  freshness: CitationFreshness,
): EligibilityCheck => {
  if (!activeNomineeIds.length) {
    return {
      ok: false,
      message: "There are no nominees to vote on. End the cycle without winners instead.",
    };
  }
  const readiness = groupCitationReadiness(activeNomineeIds, freshness);
  if (readiness.missing.length) {
    return {
      ok: false,
      message: `Write a group citation for every nominee first (${readiness.ready} of ${readiness.total} ready).`,
    };
  }
  if (readiness.stale.length) {
    return {
      ok: false,
      message: `${readiness.stale.length} group citation${readiness.stale.length === 1 ? " was" : "s were"} written before newer nominations came in. Update ${readiness.stale.length === 1 ? "it" : "them"} first (${readiness.ready} of ${readiness.total} ready).`,
    };
  }
  return { ok: true };
};

/* -------------------------------------------------------------------- tallies */

/**
 * Votes cast in the category the voter belongs to today. Someone who gained or lost
 * the Leadership Choice permission after voting has to vote again.
 */
export const votesInCurrentCategory = <T extends { voterMembershipId: string; category: string }>(
  votes: readonly T[],
  leadershipPickerIds: ReadonlySet<string>,
) =>
  votes.filter(
    (vote) =>
      !(AWARD_TYPES as readonly string[]).includes(vote.category) ||
      vote.category ===
        (leadershipPickerIds.has(vote.voterMembershipId) ? "leadership_choice" : "employee_choice"),
  );

export type TallyRow = { membershipId: string; votes: number };

export const tallyVotes = (
  votes: ReadonlyArray<{ nomineeMembershipId: string; category: string }>,
  category: AwardType,
  activeNomineeIds: readonly string[],
): TallyRow[] => {
  const counts = new Map(activeNomineeIds.map((id) => [id, 0]));
  for (const vote of votes) {
    if (vote.category !== category || !counts.has(vote.nomineeMembershipId)) continue;
    counts.set(vote.nomineeMembershipId, (counts.get(vote.nomineeMembershipId) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([membershipId, count]) => ({ membershipId, votes: count }))
    .toSorted((a, b) => b.votes - a.votes || a.membershipId.localeCompare(b.membershipId));
};

/** Top vote-getters. More than one means a tie that HR has to settle. */
export const leaders = (tally: readonly TallyRow[]) => {
  const top = tally[0]?.votes ?? 0;
  if (top <= 0) return { top: 0, ids: [] as string[], tied: false };
  const ids = tally.filter((row) => row.votes === top).map((row) => row.membershipId);
  return { top, ids, tied: ids.length > 1 };
};

/** Pre-select a winner only when one person clearly leads. */
export const suggestedWinners = (tally: readonly TallyRow[]) => {
  const lead = leaders(tally);
  return lead.tied ? [] : lead.ids;
};

/* ------------------------------------------------------------------ announcing */

export type WinnerSelection = Record<AwardType, string[]>;

export type AnnounceCheck = { ok: true; winners: WinnerSelection } | { ok: false; message: string };

export const checkAnnouncement = (
  selection: Partial<Record<AwardType, readonly string[]>>,
  activeNomineeIds: readonly string[],
  awardTypes: readonly AwardType[] = AWARD_TYPES,
  labels: Readonly<Record<string, string>> = AWARD_LABELS,
): AnnounceCheck => {
  const nominees = new Set(activeNomineeIds);
  if (!nominees.size) {
    return {
      ok: false,
      message: "There are no nominees. End the cycle without winners instead.",
    };
  }
  const winners = {} as WinnerSelection;
  for (const award of awardTypes) {
    const ids = selection[award] ?? [];
    const unique = [...new Set(ids)];
    if (unique.length !== ids.length) {
      return { ok: false, message: `${labels[award] ?? award} lists the same person twice.` };
    }
    if (unique.length > MAX_WINNERS_PER_AWARD) {
      return {
        ok: false,
        message: `${labels[award] ?? award} can have at most ${MAX_WINNERS_PER_AWARD} winners.`,
      };
    }
    if (unique.some((id) => !nominees.has(id))) {
      return { ok: false, message: "Only this month's nominees can win." };
    }
    winners[award] = unique;
  }
  if (!awardTypes.some((award) => winners[award].length)) {
    return { ok: false, message: "Choose at least one winner." };
  }
  return { ok: true, winners };
};

export const checkEndWithoutWinners = (activeNomineeIds: readonly string[]): EligibilityCheck =>
  activeNomineeIds.length
    ? {
        ok: false,
        message: "This cycle has nominees. Announce winners instead.",
      }
    : { ok: true };

/** Winners present in `next` but not in `previous`. Only these get a personal note. */
export const newlyAddedWinners = (
  previous: ReadonlyArray<{ membershipId: string; awardType: string }>,
  next: WinnerSelection,
) => {
  const had = new Set(previous.map((row) => `${row.awardType}:${row.membershipId}`));
  return Object.entries(next).flatMap(([award, ids]) =>
    ids
      .filter((membershipId) => !had.has(`${award}:${membershipId}`))
      .map((membershipId) => ({ awardType: award, membershipId })),
  );
};

/** Announced picks a correction takes away. */
export const removedWinners = (
  previous: ReadonlyArray<{ membershipId: string; awardType: string }>,
  next: WinnerSelection,
) => {
  const keep = new Set(
    Object.entries(next).flatMap(([award, ids]) =>
      ids.map((membershipId) => `${award}:${membershipId}`),
    ),
  );
  return previous
    .filter((row) => !keep.has(`${row.awardType}:${row.membershipId}`))
    .map((row) => ({ awardType: row.awardType as AwardType, membershipId: row.membershipId }));
};

export const sameWinners = (
  previous: ReadonlyArray<{ membershipId: string; awardType: string }>,
  next: WinnerSelection,
) => {
  const a = previous.map((row) => `${row.awardType}:${row.membershipId}`).toSorted();
  const b = Object.entries(next)
    .flatMap(([award, ids]) => ids.map((id) => `${award}:${id}`))
    .toSorted();
  return a.length === b.length && a.every((key, index) => key === b[index]);
};
