import { describe, expect, it } from "vitest";
import {
  canPerform,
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
  countWords,
  duePromotion,
  groupCitationReadiness,
  isCitationStale,
  isEligibleMember,
  leaders,
  newlyAddedWinners,
  periodInTimeZone,
  periodLabel,
  phaseAt,
  phaseConflictMessage,
  removedWinners,
  sameWinners,
  suggestedWinners,
  tallyVotes,
  voteCategoryFor,
  votesInCurrentCategory,
  type CycleAction,
  type RewardPhase,
} from "./reward-cycle.rules.js";

const words = (count: number) => Array.from({ length: count }, (_, i) => `word${i}`).join(" ");

const member = (id: string, overrides: Partial<Parameters<typeof isEligibleMember>[0]> = {}) => ({
  id,
  organizationId: "org-1",
  isEmployed: true,
  employmentStatus: "active",
  ...overrides,
});

describe("periods", () => {
  it("reads the month on the organization's wall clock", () => {
    // 20:00 UTC on 31 Aug is already 1 Sep in India.
    const instant = new Date("2026-08-31T20:00:00Z");
    expect(periodInTimeZone(instant, "Asia/Kolkata")).toEqual({ year: 2026, month: 9 });
    expect(periodInTimeZone(instant, "America/New_York")).toEqual({ year: 2026, month: 8 });
  });

  it("falls back to India time for a missing or broken timezone", () => {
    const instant = new Date("2026-08-31T20:00:00Z");
    expect(periodInTimeZone(instant, null)).toEqual({ year: 2026, month: 9 });
    expect(periodInTimeZone(instant, "Not/AZone")).toEqual({ year: 2026, month: 9 });
  });

  it("labels a period as Month Year, not the year as the month", () => {
    expect(periodLabel({ year: 2026, month: 1 })).toBe("January 2026");
    expect(periodLabel({ year: 2025, month: 12 })).toBe("December 2025");
  });

  it("allows the current month and recent months, never a future one", () => {
    const current = { year: 2026, month: 10 };
    expect(checkStartPeriod(current, current).ok).toBe(true);
    expect(checkStartPeriod({ year: 2026, month: 3 }, current).ok).toBe(true);
    expect(checkStartPeriod({ year: 2025, month: 10 }, current).ok).toBe(true);
    expect(checkStartPeriod({ year: 2025, month: 9 }, current).ok).toBe(false);
    expect(checkStartPeriod({ year: 2026, month: 11 }, current).ok).toBe(false);
    expect(checkStartPeriod({ year: 2027, month: 1 }, current).ok).toBe(false);
    expect(checkStartPeriod({ year: 2026, month: 13 }, current).ok).toBe(false);
    expect(checkStartPeriod({ year: 2026, month: 0 }, current).ok).toBe(false);
  });
});

describe("closing dates", () => {
  const now = new Date("2026-10-14T10:00:00Z");

  it("requires a future date within the limit", () => {
    expect(checkClosingDate(new Date("2026-10-20T10:00:00Z"), now, "nomination").ok).toBe(true);
    expect(checkClosingDate(now, now, "nomination").ok).toBe(false);
    expect(checkClosingDate(new Date("2026-10-13T10:00:00Z"), now, "voting").ok).toBe(false);
    expect(checkClosingDate(new Date("2027-01-30T10:00:00Z"), now, "voting").ok).toBe(false);
    expect(checkClosingDate(new Date("nope"), now, "voting").ok).toBe(false);
  });

  it("moves nominations to review once the date passes", () => {
    const cycle = {
      phase: "nomination" as const,
      nominationClosesAt: new Date("2026-10-14T09:00:00Z"),
      votingClosesAt: null,
    };
    expect(duePromotion(cycle, now)).toEqual({ to: "review", closedAt: cycle.nominationClosesAt });
    expect(phaseAt(cycle, now)).toBe("review");
    expect(duePromotion(cycle, new Date("2026-10-14T08:59:59Z"))).toBeNull();
  });

  it("closes voting once the date passes", () => {
    const cycle = {
      phase: "voting" as const,
      nominationClosesAt: new Date("2026-10-01T00:00:00Z"),
      votingClosesAt: new Date("2026-10-14T10:00:00Z"),
    };
    expect(duePromotion(cycle, now)).toEqual({ to: "closed", closedAt: cycle.votingClosesAt });
    expect(phaseAt(cycle, now)).toBe("closed");
  });

  it("never advances review, closed, or announced on its own", () => {
    const past = new Date("2026-01-01T00:00:00Z");
    for (const phase of ["review", "closed", "announced"] as const) {
      expect(duePromotion({ phase, nominationClosesAt: past, votingClosesAt: past }, now)).toBe(
        null,
      );
    }
  });

  it("does not close voting that has no closing date yet", () => {
    expect(
      duePromotion({ phase: "voting", nominationClosesAt: new Date(0), votingClosesAt: null }, now),
    ).toBeNull();
  });
});

describe("transitions", () => {
  const table: Array<[CycleAction, RewardPhase[]]> = [
    ["close_nominations", ["nomination"]],
    ["open_voting", ["review"]],
    ["close_voting", ["voting"]],
    ["reopen_nominations", ["review", "voting"]],
    ["reopen_voting", ["closed"]],
    ["edit_nomination_deadline", ["nomination"]],
    ["edit_voting_deadline", ["voting"]],
    ["announce", ["closed"]],
    ["end_without_winners", ["review", "closed"]],
    ["correct_announcement", ["announced"]],
    ["edit_group_citation", ["nomination", "review"]],
    ["remove_nomination", ["nomination", "review"]],
  ];
  const phases: RewardPhase[] = ["nomination", "review", "voting", "closed", "announced"];

  it.each(table)("%s is allowed only from %j", (action, allowed) => {
    for (const phase of phases) {
      expect(canPerform(action, phase)).toBe(allowed.includes(phase));
    }
  });

  it("rejects a stale click with a refresh hint", () => {
    expect(phaseConflictMessage("close_voting", "announced")).toMatch(/Refresh/);
    expect(phaseConflictMessage("announce", "announced")).toMatch(/winners are announced/);
    expect(phaseConflictMessage("announce", "closed")).toBeNull();
  });

  it("cannot send an announced cycle back to voting or nominations", () => {
    expect(canPerform("reopen_voting", "announced")).toBe(false);
    expect(canPerform("reopen_nominations", "announced")).toBe(false);
    expect(canPerform("close_nominations", "announced")).toBe(false);
  });
});

describe("citations", () => {
  it("counts words, ignoring whitespace and stray punctuation", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("     \n\t ")).toBe(0);
    expect(countWords("Great   work\non the  launch !")).toBe(5);
    expect(countWords("— – - … !!")).toBe(0);
  });

  it("enforces 25 to 400 words on the server", () => {
    expect(checkCitation(words(24)).ok).toBe(false);
    expect(checkCitation(words(25)).ok).toBe(true);
    expect(checkCitation(words(400)).ok).toBe(true);
    expect(checkCitation(words(401)).ok).toBe(false);
    expect(checkCitation(" ".repeat(500)).ok).toBe(false);
  });

  it("returns the normalized text", () => {
    const result = checkCitation(`  ${words(25)}  \r\n\r\n\r\n  more   `);
    expect(result.ok && result.text).toBe(`${words(25)}\n\nmore`);
  });

  it("requires a non-blank group citation with a ceiling", () => {
    expect(checkGroupCitation("   ").ok).toBe(false);
    expect(checkGroupCitation("Led the migration.").ok).toBe(true);
    expect(checkGroupCitation(words(601)).ok).toBe(false);
  });

  it("requires a removal reason", () => {
    expect(checkRemovalReason("  ").ok).toBe(false);
    expect(checkRemovalReason("Duplicate of another nomination").ok).toBe(true);
    expect(checkRemovalReason("x".repeat(501)).ok).toBe(false);
  });
});

describe("eligibility", () => {
  it("only counts employed, active members of the same entity", () => {
    expect(isEligibleMember(member("a"), "org-1")).toBe(true);
    expect(isEligibleMember(member("a", { employmentStatus: "exited" }), "org-1")).toBe(false);
    expect(isEligibleMember(member("a", { isEmployed: false }), "org-1")).toBe(false);
    expect(isEligibleMember(member("a", { organizationId: "org-2" }), "org-1")).toBe(false);
    expect(isEligibleMember(null, "org-1")).toBe(false);
  });

  it("blocks self nomination and ineligible nominees", () => {
    const base = { entityId: "org-1", nominator: member("a") };
    expect(checkNomination({ ...base, nominee: member("b") }).ok).toBe(true);
    expect(checkNomination({ ...base, nominee: member("a") }).ok).toBe(false);
    expect(
      checkNomination({ ...base, nominee: member("b", { employmentStatus: "exited" }) }).ok,
    ).toBe(false);
    expect(checkNomination({ ...base, nominee: member("b", { organizationId: "org-2" }) }).ok).toBe(
      false,
    );
    expect(checkNomination({ ...base, nominee: null }).ok).toBe(false);
    expect(
      checkNomination({
        entityId: "org-1",
        nominator: member("a", { isEmployed: false }),
        nominee: member("b"),
      }).ok,
    ).toBe(false);
  });

  it("only allows votes for nominees, never for yourself", () => {
    const nominees = new Set(["b", "a"]);
    const vote = (voter: ReturnType<typeof member>, nomineeId: string) =>
      checkVote({ entityId: "org-1", voter, nomineeId, activeNomineeIds: nominees }).ok;
    expect(vote(member("a"), "b")).toBe(true);
    expect(vote(member("a"), "a")).toBe(false);
    expect(vote(member("a"), "c")).toBe(false);
    expect(vote(member("a", { employmentStatus: "exited" }), "b")).toBe(false);
  });

  it("puts leadership pickers in the Leadership category", () => {
    expect(voteCategoryFor(["rewards.self.participate"])).toBe("employee_choice");
    expect(voteCategoryFor(["rewards.self.participate", "rewards.leadership_pick"])).toBe(
      "leadership_choice",
    );
  });
});

describe("group citation readiness", () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 9, 14, 10, minute));
  const fresh = (cited: string[]) => ({
    citedAt: new Map(cited.map((id) => [id, at(30)])),
    nominatedAt: new Map<string, Date>(),
  });

  it("counts ready nominees and blocks voting until all are done", () => {
    expect(groupCitationReadiness(["a", "b", "c"], fresh(["a", "c", "z"]))).toEqual({
      total: 3,
      ready: 2,
      missing: ["b"],
      stale: [],
    });
    expect(checkOpenVoting(["a", "b"], fresh(["a"])).ok).toBe(false);
    expect(checkOpenVoting(["a", "b"], fresh(["a", "b"])).ok).toBe(true);
    expect(checkOpenVoting([], fresh([])).ok).toBe(false);
  });

  it("treats a citation saved before the newest nomination as out of date", () => {
    const freshness = {
      citedAt: new Map([
        ["a", at(30)],
        ["b", at(30)],
        ["c", at(30)],
      ]),
      nominatedAt: new Map([
        ["a", at(10)],
        ["b", at(45)],
        ["c", at(30)],
      ]),
    };
    expect(isCitationStale(freshness, "a")).toBe(false);
    expect(isCitationStale(freshness, "b")).toBe(true);
    expect(isCitationStale(freshness, "c")).toBe(false);
    expect(groupCitationReadiness(["a", "b", "c"], freshness)).toEqual({
      total: 3,
      ready: 2,
      missing: [],
      stale: ["b"],
    });
    const blocked = checkOpenVoting(["a", "b", "c"], freshness);
    expect(blocked.ok).toBe(false);
    expect(blocked.ok ? "" : blocked.message).toContain("Update it first");
  });
});

describe("vote category", () => {
  const votes = [
    { voterMembershipId: "emp", nomineeMembershipId: "a", category: "employee_choice" },
    { voterMembershipId: "lead", nomineeMembershipId: "a", category: "leadership_choice" },
    { voterMembershipId: "promoted", nomineeMembershipId: "b", category: "employee_choice" },
    { voterMembershipId: "demoted", nomineeMembershipId: "b", category: "leadership_choice" },
  ];

  it("counts only votes in the category each voter belongs to today", () => {
    const kept = votesInCurrentCategory(votes, new Set(["lead", "promoted"]));
    expect(kept.map((vote) => vote.voterMembershipId)).toEqual(["emp", "lead"]);
    expect(tallyVotes(kept, "employee_choice", ["a", "b"])).toEqual([
      { membershipId: "a", votes: 1 },
      { membershipId: "b", votes: 0 },
    ]);
  });
});

describe("tallies and ties", () => {
  const votes = [
    { nomineeMembershipId: "a", category: "employee_choice" },
    { nomineeMembershipId: "a", category: "employee_choice" },
    { nomineeMembershipId: "b", category: "employee_choice" },
    { nomineeMembershipId: "b", category: "employee_choice" },
    { nomineeMembershipId: "c", category: "leadership_choice" },
    { nomineeMembershipId: "removed", category: "employee_choice" },
  ];

  it("counts per category and ignores votes for people no longer nominated", () => {
    const tally = tallyVotes(votes, "employee_choice", ["a", "b", "c"]);
    expect(tally).toEqual([
      { membershipId: "a", votes: 2 },
      { membershipId: "b", votes: 2 },
      { membershipId: "c", votes: 0 },
    ]);
    expect(tallyVotes(votes, "leadership_choice", ["a", "b", "c"])[0]).toEqual({
      membershipId: "c",
      votes: 1,
    });
  });

  it("flags ties and only pre-selects a clear leader", () => {
    const tied = tallyVotes(votes, "employee_choice", ["a", "b", "c"]);
    expect(leaders(tied)).toEqual({ top: 2, ids: ["a", "b"], tied: true });
    expect(suggestedWinners(tied)).toEqual([]);

    const clear = tallyVotes(votes, "leadership_choice", ["a", "b", "c"]);
    expect(leaders(clear)).toEqual({ top: 1, ids: ["c"], tied: false });
    expect(suggestedWinners(clear)).toEqual(["c"]);
  });

  it("suggests nobody when nobody got a vote", () => {
    const none = tallyVotes([], "employee_choice", ["a", "b"]);
    expect(leaders(none)).toEqual({ top: 0, ids: [], tied: false });
    expect(suggestedWinners(none)).toEqual([]);
  });
});

describe("announcing", () => {
  const nominees = ["a", "b", "c"];

  it("allows one award to be left empty", () => {
    const result = checkAnnouncement({ employee_choice: ["a"] }, nominees);
    expect(result).toEqual({
      ok: true,
      winners: { employee_choice: ["a"], leadership_choice: [] },
    });
  });

  it("allows the same person to win both awards", () => {
    expect(
      checkAnnouncement({ employee_choice: ["a"], leadership_choice: ["a"] }, nominees).ok,
    ).toBe(true);
  });

  it("rejects non-nominees, duplicates, empty selections, and too many winners", () => {
    expect(checkAnnouncement({ employee_choice: ["admin"] }, nominees).ok).toBe(false);
    expect(checkAnnouncement({ employee_choice: ["a", "a"] }, nominees).ok).toBe(false);
    expect(checkAnnouncement({ employee_choice: [], leadership_choice: [] }, nominees).ok).toBe(
      false,
    );
    expect(checkAnnouncement({}, nominees).ok).toBe(false);
    expect(
      checkAnnouncement({ employee_choice: ["1", "2", "3", "4", "5", "6"] }, [
        "1",
        "2",
        "3",
        "4",
        "5",
        "6",
      ]).ok,
    ).toBe(false);
  });

  it("refuses to announce when there were no nominees", () => {
    expect(checkAnnouncement({ employee_choice: ["a"] }, []).ok).toBe(false);
  });

  it("only ends without winners when nobody was nominated", () => {
    expect(checkEndWithoutWinners([]).ok).toBe(true);
    expect(checkEndWithoutWinners(["a"]).ok).toBe(false);
  });

  it("finds only the newly added winners on a correction", () => {
    const previous = [
      { awardType: "employee_choice", membershipId: "a" },
      { awardType: "leadership_choice", membershipId: "b" },
    ];
    const next = { employee_choice: ["a", "c"], leadership_choice: ["a"] };
    expect(newlyAddedWinners(previous, next)).toEqual([
      { awardType: "employee_choice", membershipId: "c" },
      { awardType: "leadership_choice", membershipId: "a" },
    ]);
    expect(sameWinners(previous, next)).toBe(false);
    expect(sameWinners(previous, { employee_choice: ["a"], leadership_choice: ["b"] })).toBe(true);
    expect(removedWinners(previous, next)).toEqual([
      { awardType: "leadership_choice", membershipId: "b" },
    ]);
  });
});
