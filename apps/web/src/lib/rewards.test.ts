import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  announcedSelection,
  canReopenNominations,
  citationCheck,
  closingIsValid,
  closingWithinLimit,
  countWords,
  emptySelection,
  fromLocalInputValue,
  groupCitationDraft,
  offLeaderPicks,
  phaseSteps,
  nominationCountLabel,
  sameSelection,
  selectionCount,
  startableMonths,
  suggestedSelection,
  toggleWinner,
  toLocalInputValue,
  voteUnchanged,
  visiblePhaseSteps,
  type AdminNominee,
  type AdminResults,
  type RewardBallot,
  type RewardCycle,
} from "./rewards";

const cycle = (overrides: Partial<RewardCycle> = {}): RewardCycle => ({
  id: "c1",
  periodYear: 2026,
  periodMonth: 9,
  label: "September 2026",
  phase: "nomination",
  nominationOpenedAt: "2026-09-01T04:00:00.000Z",
  nominationClosesAt: "2026-09-10T12:30:00.000Z",
  nominationClosedAt: null,
  votingOpenedAt: null,
  votingClosesAt: null,
  votingClosedAt: null,
  announcedAt: null,
  endedWithoutWinners: false,
  createdAt: "2026-09-01T04:00:00.000Z",
  ...overrides,
});

const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(" ");

const results = (): AdminResults => ({
  cycle: cycle({ phase: "closed" }),
  nomineeCount: 3,
  awards: [
    {
      award: "employee_choice",
      label: "Employee's Choice",
      tally: [
        { membershipId: "a", votes: 4, person: null, left: false },
        { membershipId: "b", votes: 2, person: null, left: false },
      ],
      topVotes: 4,
      leaderIds: ["a"],
      tied: false,
      suggested: ["a"],
      winners: [],
    },
    {
      award: "leadership_choice",
      label: "Leadership Choice",
      tally: [
        { membershipId: "b", votes: 1, person: null, left: false },
        { membershipId: "c", votes: 1, person: null, left: false },
      ],
      topVotes: 1,
      leaderIds: ["b", "c"],
      tied: true,
      suggested: [],
      winners: [],
    },
  ],
});

describe("countWords and citationCheck", () => {
  it("ignores punctuation-only tokens and extra whitespace", () => {
    assert.equal(countWords("  Great   work — really!  "), 3);
    assert.equal(countWords(""), 0);
    assert.equal(countWords("   \n\t "), 0);
  });

  it("enforces 25 to 400 words", () => {
    assert.equal(citationCheck(words(24)).ok, false);
    assert.match(citationCheck(words(24)).hint, /1 more word needed/);
    assert.equal(citationCheck(words(25)).ok, true);
    assert.equal(citationCheck(words(400)).ok, true);
    assert.equal(citationCheck(words(401)).ok, false);
  });
});

describe("groupCitationDraft", () => {
  const nominee = (overrides: Partial<AdminNominee>): AdminNominee => ({
    membershipId: "n1",
    person: null,
    onBallot: true,
    activeNominations: 1,
    groupCitation: null,
    groupCitationStale: false,
    votes: { employee_choice: 0, leadership_choice: 0 },
    nominations: [
      {
        id: "x1",
        status: "active",
        citation: " First citation ",
        nominator: null,
        createdAt: "",
        updatedAt: "",
        removedAt: null,
        removalReason: null,
        removedBy: null,
      },
      {
        id: "x2",
        status: "removed",
        citation: "Removed text must not leak",
        nominator: null,
        createdAt: "",
        updatedAt: "",
        removedAt: "",
        removalReason: "Off topic",
        removedBy: null,
      },
      {
        id: "x3",
        status: "active",
        citation: "Second citation",
        nominator: null,
        createdAt: "",
        updatedAt: "",
        removedAt: null,
        removalReason: null,
        removedBy: null,
      },
    ],
    ...overrides,
  });

  it("joins only active citations when nothing is saved", () => {
    assert.equal(groupCitationDraft(nominee({})), "First citation\n\nSecond citation");
  });

  it("prefers the saved group citation", () => {
    assert.equal(
      groupCitationDraft(nominee({ groupCitation: { text: "Saved", updatedAt: null } })),
      "Saved",
    );
  });

  it("adds citations that came in after the saved text", () => {
    const base = nominee({});
    const draft = groupCitationDraft({
      ...base,
      groupCitation: { text: "Saved", updatedAt: "2026-09-05T10:00:00.000Z" },
      nominations: [
        { ...base.nominations[0]!, updatedAt: "2026-09-04T10:00:00.000Z" },
        { ...base.nominations[1]!, updatedAt: "2026-09-06T10:00:00.000Z" },
        { ...base.nominations[2]!, updatedAt: "2026-09-06T10:00:00.000Z" },
      ],
    });
    assert.equal(draft, "Saved\n\nSecond citation");
  });
});

describe("voteUnchanged", () => {
  const ballot = (myVote: RewardBallot["myVote"]): RewardBallot => ({
    cycle: cycle({ phase: "voting" }),
    category: "employee_choice",
    nominees: [],
    myVote,
    otherCategoryVote: false,
  });
  const vote = (overrides: Partial<NonNullable<RewardBallot["myVote"]>> = {}) => ({
    nomineeMembershipId: "a",
    category: "employee_choice" as const,
    updatedAt: null,
    onBallot: true,
    ...overrides,
  });

  it("skips saving only when the counted vote already matches", () => {
    assert.equal(voteUnchanged(ballot(vote()), "a"), true);
    assert.equal(voteUnchanged(ballot(vote()), "b"), false);
    assert.equal(voteUnchanged(ballot(null), "a"), false);
  });

  it("saves again when the vote is in another category or off the ballot", () => {
    assert.equal(voteUnchanged(ballot(vote({ category: "leadership_choice" })), "a"), false);
    assert.equal(voteUnchanged(ballot(vote({ onBallot: false })), "a"), false);
  });
});

describe("dates", () => {
  it("round-trips a datetime-local value", () => {
    const iso = fromLocalInputValue("2026-10-20T18:00");
    assert.ok(iso);
    assert.equal(toLocalInputValue(iso), "2026-10-20T18:00");
  });

  it("rejects blank, invalid and past closing dates", () => {
    const now = new Date("2026-10-14T10:00:00");
    assert.equal(fromLocalInputValue(""), null);
    assert.equal(fromLocalInputValue("not a date"), null);
    assert.equal(closingIsValid("2026-10-14T09:59", now), false);
    assert.equal(closingIsValid("2026-10-14T10:01", now), true);
  });

  it("keeps closing dates within 60 days", () => {
    const now = new Date("2026-10-14T10:00:00");
    assert.equal(closingWithinLimit("2026-12-13T10:00", now), true);
    assert.equal(closingWithinLimit("2026-12-13T10:01", now), false);
  });
});

describe("startableMonths", () => {
  it("offers the current month back through 12 months, minus existing cycles", () => {
    const options = startableMonths({ year: 2026, month: 2 }, [
      { periodYear: 2026, periodMonth: 2 },
      { periodYear: 2025, periodMonth: 12 },
    ]);
    assert.equal(options.length, 11);
    assert.deepEqual(
      options.slice(0, 2).map((row) => [row.year, row.month]),
      [
        [2026, 1],
        [2025, 11],
      ],
    );
    assert.deepEqual(options.at(-1) && [options.at(-1)!.year, options.at(-1)!.month], [2025, 2]);
  });
});

describe("phaseSteps", () => {
  it("marks earlier steps done and shows the due date of the current one", () => {
    const steps = phaseSteps(cycle({ phase: "voting", votingClosesAt: "2026-09-20T12:00:00Z" }));
    assert.deepEqual(
      steps.map((step) => step.state),
      ["done", "done", "current", "upcoming", "upcoming"],
    );
    assert.equal(steps[2]!.at, "2026-09-20T12:00:00Z");
    assert.equal(steps[2]!.due, true);
  });

  it("marks every step done once announced", () => {
    const steps = phaseSteps(cycle({ phase: "announced", announcedAt: "2026-10-01T00:00:00Z" }));
    assert.ok(steps.every((step) => step.state === "done"));
  });

  it("skips the voting steps of a month that ended without winners", () => {
    const steps = phaseSteps(
      cycle({
        phase: "announced",
        endedWithoutWinners: true,
        nominationClosedAt: "2026-09-10T12:30:00Z",
        announcedAt: "2026-09-12T00:00:00Z",
      }),
    );
    assert.deepEqual(
      steps.map((step) => step.state),
      ["done", "done", "skipped", "skipped", "done"],
    );
    assert.equal(steps[4]!.label, "No winners");
  });

  it("shows four public steps and keeps nominations current during HR review", () => {
    const steps = visiblePhaseSteps(cycle({ phase: "review" }));
    assert.deepEqual(
      steps.map(({ phase, state }) => [phase, state]),
      [
        ["nomination", "current"],
        ["voting", "upcoming"],
        ["closed", "upcoming"],
        ["announced", "upcoming"],
      ],
    );
  });

  it("allows reopening nominations only from review", () => {
    assert.equal(canReopenNominations("review"), true);
    assert.equal(canReopenNominations("voting"), false);
  });

  it("uses the active nomination count and correct grammar for its accessible label", () => {
    assert.equal(nominationCountLabel(1, "Alex"), "View 1 person who nominated Alex");
    assert.equal(nominationCountLabel(2, "Alex"), "View 2 people who nominated Alex");
  });
});

describe("winner selection", () => {
  it("suggests only a clear leader and leaves a tie for HR", () => {
    const selection = suggestedSelection(results());
    assert.deepEqual(selection, { employee_choice: ["a"], leadership_choice: [] });
  });

  it("toggles, counts and compares selections", () => {
    let selection = emptySelection();
    selection = toggleWinner(selection, "leadership_choice", "c");
    selection = toggleWinner(selection, "employee_choice", "a");
    assert.equal(selectionCount(selection), 2);
    assert.ok(sameSelection(selection, { employee_choice: ["a"], leadership_choice: ["c"] }));
    selection = toggleWinner(selection, "leadership_choice", "c");
    assert.equal(selectionCount(selection), 1);
  });

  it("flags picks that are not the top vote-getter", () => {
    const picks = offLeaderPicks(results(), {
      employee_choice: ["b"],
      leadership_choice: ["c"],
    });
    assert.deepEqual(picks, [{ award: "employee_choice", membershipId: "b" }]);
  });

  it("starts a correction from the announced winners", () => {
    const data = results();
    data.awards[0]!.winners = [
      {
        id: "w1",
        awardType: "employee_choice",
        membershipId: "a",
        person: null,
        citation: "",
        voteCount: 4,
        announcedAt: null,
      },
    ];
    assert.deepEqual(announcedSelection(data), { employee_choice: ["a"], leadership_choice: [] });
  });
});
