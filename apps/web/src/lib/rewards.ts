export type RewardPhase = "nomination" | "review" | "voting" | "closed" | "announced";
export type AwardType = "employee_choice" | "leadership_choice";

export const AWARD_TYPES: AwardType[] = ["employee_choice", "leadership_choice"];

export const AWARD_LABELS: Record<AwardType, string> = {
  employee_choice: "Employee's Choice",
  leadership_choice: "Leadership Choice",
};

export const CITATION_MIN_WORDS = 25;
export const CITATION_MAX_WORDS = 400;
export const GROUP_CITATION_MAX_WORDS = 600;
export const REMOVAL_REASON_MAX_CHARS = 500;

export type RewardPerson = {
  id: string;
  name: string;
  avatarUrl: string | null;
  designation: string | null;
  department: string | null;
};

export type RewardCycle = {
  id: string;
  periodYear: number;
  periodMonth: number;
  label: string;
  phase: RewardPhase;
  nominationOpenedAt: string;
  nominationClosesAt: string;
  nominationClosedAt: string | null;
  votingOpenedAt: string | null;
  votingClosesAt: string | null;
  votingClosedAt: string | null;
  announcedAt: string | null;
  endedWithoutWinners: boolean;
  createdAt: string;
};

export type CycleRef = Pick<RewardCycle, "id" | "label" | "periodYear" | "periodMonth" | "phase">;

export type RewardWinner = {
  id: string;
  awardType: AwardType;
  membershipId: string;
  person: RewardPerson | null;
  citation: string;
  voteCount: number;
  announcedAt: string | null;
};

export type MyRewardsDashboard = {
  eligible: boolean;
  current: {
    cycle: RewardCycle;
    myNominations: number;
    nomineeCount: number;
    voteCategory: AwardType;
    myVote: { category: AwardType; nominee: RewardPerson | null; onBallot: boolean } | null;
    otherCategoryVote: boolean;
  } | null;
  years: number[];
  year: number;
  winners: Array<{
    cycle: CycleRef;
    announcedAt: string | null;
    endedWithoutWinners: boolean;
    winners: RewardWinner[];
  }>;
  nominations: Array<{
    id: string;
    cycle: CycleRef;
    nominee: RewardPerson | null;
    citation: string;
    status: "active" | "withdrawn" | "removed";
    removalReason: string | null;
    createdAt: string;
    updatedAt: string;
    editable: boolean;
  }>;
  awards: Array<{
    id: string;
    cycle: CycleRef;
    awardType: AwardType;
    citation: string;
    voteCount: number;
    announcedAt: string | null;
  }>;
  received: Array<{
    id: string;
    cycle: CycleRef;
    nominator: RewardPerson | null;
    citation: string;
    createdAt: string;
  }>;
};

export type RewardCandidate = RewardPerson & { alreadyNominated: boolean };

export type RewardBallot = {
  cycle: RewardCycle | null;
  category: AwardType;
  nominees: Array<{
    membershipId: string;
    person: RewardPerson | null;
    citation: string;
    isSelf: boolean;
  }>;
  myVote: {
    nomineeMembershipId: string;
    category: AwardType;
    updatedAt: string | null;
    onBallot: boolean;
  } | null;
  otherCategoryVote: boolean;
};

/** Saving the ballot is a no-op only when my counted vote already matches the choice. */
export const voteUnchanged = (ballot: RewardBallot | null, choice: string) =>
  Boolean(
    ballot?.myVote &&
    ballot.myVote.onBallot &&
    ballot.myVote.category === ballot.category &&
    ballot.myVote.nomineeMembershipId === choice,
  );

export type RewardHighlights = {
  cycle: CycleRef;
  announcedAt: string | null;
  winners: RewardWinner[];
  myAwards: AwardType[];
} | null;

export type AdminCycleRow = RewardCycle & {
  counts: { nominations: number; nominees: number; votes: number; winners: number };
};

export type AdminCycleList = {
  currentPeriod: { year: number; month: number };
  cycles: AdminCycleRow[];
};

export type AdminNomination = {
  id: string;
  status: "active" | "withdrawn" | "removed";
  citation: string;
  nominator: RewardPerson | null;
  createdAt: string;
  updatedAt: string;
  removedAt: string | null;
  removalReason: string | null;
  removedBy: RewardPerson | null;
};

export type AdminNominee = {
  membershipId: string;
  person: RewardPerson | null;
  onBallot: boolean;
  activeNominations: number;
  nominations: AdminNomination[];
  groupCitation: { text: string; updatedAt: string | null } | null;
  /** Saved before the newest nomination came in or was edited. */
  groupCitationStale: boolean;
  votes: Record<AwardType, number>;
};

export type AdminCycleDetail = {
  cycle: RewardCycle;
  nominees: AdminNominee[];
  readiness: { total: number; ready: number; missing: string[]; stale: string[] };
  voters: { employee_choice: number; leadership_choice: number; eligible: number };
  winners: RewardWinner[];
};

export type AdminResults = {
  cycle: RewardCycle;
  nomineeCount: number;
  awards: Array<{
    award: AwardType;
    label: string;
    /** `left` rows are earlier winners who are no longer on the ballot. */
    tally: Array<{
      membershipId: string;
      votes: number;
      person: RewardPerson | null;
      left: boolean;
    }>;
    topVotes: number;
    leaderIds: string[];
    tied: boolean;
    suggested: string[];
    winners: RewardWinner[];
  }>;
};

/* ------------------------------------------------------------------ phases */

export const PHASE_STEPS: Array<{ phase: RewardPhase; label: string }> = [
  { phase: "nomination", label: "Nominations" },
  { phase: "review", label: "HR review" },
  { phase: "voting", label: "Voting" },
  { phase: "closed", label: "Results" },
  { phase: "announced", label: "Winners" },
];

export const PHASE_LABELS: Record<RewardPhase, string> = {
  nomination: "Nominations open",
  review: "In review",
  voting: "Voting open",
  closed: "Voting closed",
  announced: "Announced",
};

const phaseIndex = (phase: RewardPhase) => PHASE_STEPS.findIndex((step) => step.phase === phase);

export type StepState = "done" | "current" | "upcoming" | "skipped";

/** Stepper rows with the real date each step happened or is due. */
export const phaseSteps = (cycle: RewardCycle) => {
  const current = phaseIndex(cycle.phase);
  // A month that ended from review never voted, so those steps did not happen.
  const skipped = new Set<RewardPhase>(
    cycle.endedWithoutWinners && !cycle.votingClosedAt ? ["voting", "closed"] : [],
  );
  const dateFor: Record<RewardPhase, { at: string | null; due: boolean }> = {
    nomination: cycle.nominationClosedAt
      ? { at: cycle.nominationClosedAt, due: false }
      : { at: cycle.nominationClosesAt, due: true },
    review: { at: cycle.votingOpenedAt, due: false },
    voting: cycle.votingClosedAt
      ? { at: cycle.votingClosedAt, due: false }
      : { at: cycle.votingClosesAt, due: true },
    closed: { at: cycle.announcedAt ?? cycle.votingClosedAt, due: false },
    announced: { at: cycle.announcedAt, due: false },
  };
  return PHASE_STEPS.map((step, index) => {
    if (skipped.has(step.phase)) {
      return { ...step, state: "skipped" as StepState, at: null, due: false };
    }
    const state: StepState =
      cycle.phase === "announced" || index < current
        ? "done"
        : index === current
          ? "current"
          : "upcoming";
    const label =
      step.phase === "announced" && cycle.endedWithoutWinners ? "No winners" : step.label;
    return { ...step, label, state, ...dateFor[step.phase] };
  });
};

/** Employee-facing progress omits the internal HR review stage. */
export const visiblePhaseSteps = (cycle: RewardCycle) =>
  phaseSteps(cycle)
    .filter((step) => step.phase !== "review")
    .map((step) =>
      cycle.phase === "review" && step.phase === "nomination"
        ? Object.assign({}, step, { state: "current" as StepState })
        : step,
    );

export const canReopenNominations = (phase: RewardPhase) => phase === "review";

export const nominationCountLabel = (count: number, nomineeName: string) =>
  `View ${count} ${count === 1 ? "person" : "people"} who nominated ${nomineeName}`;

/* -------------------------------------------------------------------- text */

export const countWords = (value: string) => {
  const trimmed = value.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
};

export type WordCheck = { words: number; ok: boolean; hint: string };

export const citationCheck = (value: string): WordCheck => {
  const words = countWords(value);
  if (words < CITATION_MIN_WORDS) {
    const left = CITATION_MIN_WORDS - words;
    return { words, ok: false, hint: `${left} more word${left === 1 ? "" : "s"} needed` };
  }
  if (words > CITATION_MAX_WORDS) {
    return { words, ok: false, hint: `${words - CITATION_MAX_WORDS} words over the limit` };
  }
  return { words, ok: true, hint: `${words} / ${CITATION_MAX_WORDS} words` };
};

/**
 * Starting text for a group citation: every active citation, oldest first. Once one is
 * saved, it is the saved text followed by any citations added or edited after it.
 */
export const groupCitationDraft = (nominee: AdminNominee) => {
  const active = nominee.nominations.filter((row) => row.status === "active");
  const join = (rows: AdminNomination[]) =>
    rows
      .map((row) => row.citation.trim())
      .filter(Boolean)
      .join("\n\n");
  const saved = nominee.groupCitation;
  if (!saved) return join(active);
  const savedAt = saved.updatedAt ? new Date(saved.updatedAt).getTime() : Number.NaN;
  if (Number.isNaN(savedAt)) return saved.text;
  const newer = join(active.filter((row) => new Date(row.updatedAt).getTime() > savedAt));
  return newer ? `${saved.text}\n\n${newer}` : saved.text;
};

/* ------------------------------------------------------------------ dates */

const pad = (value: number) => String(value).padStart(2, "0");

/** Value for an `<input type="datetime-local">` in the browser's timezone. */
export const toLocalInputValue = (iso: string | Date | null | undefined) => {
  if (!iso) return "";
  const date = typeof iso === "string" ? new Date(iso) : iso;
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

/** ISO instant for a `datetime-local` value, or null when blank or invalid. */
export const fromLocalInputValue = (value: string) => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

/** A default closing time `days` from now, at 6 pm local time. */
export const defaultClosing = (days: number, now = new Date()) => {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  date.setHours(18, 0, 0, 0);
  return toLocalInputValue(date);
};

export const closingIsValid = (value: string, now = new Date()) => {
  const iso = fromLocalInputValue(value);
  return Boolean(iso && new Date(iso).getTime() > now.getTime());
};

/** Matches the API: closing dates further out than this are almost certainly typos. */
export const MAX_PHASE_DAYS = 60;

export const closingWithinLimit = (value: string, now = new Date()) => {
  const iso = fromLocalInputValue(value);
  return Boolean(
    iso && new Date(iso).getTime() - now.getTime() <= MAX_PHASE_DAYS * 24 * 60 * 60 * 1000,
  );
};

export const formatDateTime = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
};

export const formatDate = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

/** "closes in 3 days" style hint for a closing date. */
export const timeLeft = (iso: string | null | undefined, now = new Date()) => {
  if (!iso) return null;
  const ms = new Date(iso).getTime() - now.getTime();
  if (!Number.isFinite(ms)) return null;
  if (ms <= 0) return "closing now";
  const hours = Math.round(ms / 3_600_000);
  if (hours < 1) return "closes within the hour";
  if (hours < 48) return `closes in ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.round(hours / 24);
  return `closes in ${days} days`;
};

/* ------------------------------------------------------------------ periods */

export const periodLabel = (year: number, month: number) =>
  new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

/** Months HR can start: the current month back through the last year, minus ones that exist. */
export const startableMonths = (
  current: { year: number; month: number },
  existing: ReadonlyArray<{ periodYear: number; periodMonth: number }>,
  backfill = 12,
) => {
  const taken = new Set(existing.map((row) => `${row.periodYear}-${row.periodMonth}`));
  const options: Array<{ value: string; label: string; year: number; month: number }> = [];
  for (let offset = 0; offset <= backfill; offset += 1) {
    const index = current.year * 12 + (current.month - 1) - offset;
    const year = Math.floor(index / 12);
    const month = (index % 12) + 1;
    if (taken.has(`${year}-${month}`)) continue;
    options.push({ value: `${year}-${month}`, label: periodLabel(year, month), year, month });
  }
  return options;
};

/* ----------------------------------------------------------------- announce */

export type WinnerSelection = Record<AwardType, string[]>;

export const emptySelection = (): WinnerSelection => ({
  employee_choice: [],
  leadership_choice: [],
});

/** First-announcement defaults: a clear leader per award, nobody when tied. */
export const suggestedSelection = (results: AdminResults): WinnerSelection => {
  const selection = emptySelection();
  for (const award of results.awards) selection[award.award] = [...award.suggested];
  return selection;
};

/** Correction defaults: the winners already announced. */
export const announcedSelection = (results: AdminResults): WinnerSelection => {
  const selection = emptySelection();
  for (const award of results.awards) {
    selection[award.award] = award.winners.map((row) => row.membershipId);
  }
  return selection;
};

export const toggleWinner = (
  selection: WinnerSelection,
  award: AwardType,
  membershipId: string,
): WinnerSelection => {
  const has = selection[award].includes(membershipId);
  return {
    ...selection,
    [award]: has
      ? selection[award].filter((id) => id !== membershipId)
      : [...selection[award], membershipId],
  };
};

export const selectionCount = (selection: WinnerSelection) =>
  AWARD_TYPES.reduce((sum, award) => sum + selection[award].length, 0);

export const sameSelection = (a: WinnerSelection, b: WinnerSelection) =>
  AWARD_TYPES.every(
    (award) => a[award].length === b[award].length && a[award].every((id) => b[award].includes(id)),
  );

/** Picks that are not the top vote-getter, so the dialog can ask HR to confirm them. */
export const offLeaderPicks = (results: AdminResults, selection: WinnerSelection) =>
  results.awards.flatMap((award) => {
    const left = new Set(award.tally.filter((row) => row.left).map((row) => row.membershipId));
    return selection[award.award]
      .filter((id) => !award.leaderIds.includes(id) && !left.has(id))
      .map((id) => ({ award: award.award, membershipId: id }));
  });
