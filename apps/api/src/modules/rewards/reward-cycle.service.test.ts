import { beforeEach, describe, expect, it, vi } from "vitest";

const { tx, prisma } = vi.hoisted(() => {
  const tx = {
    $queryRaw: vi.fn(),
    rewardCycle: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
    rewardNomination: { findMany: vi.fn() },
    rewardGroupCitation: { findMany: vi.fn() },
    rewardVote: { findMany: vi.fn() },
    auditLog: { create: vi.fn() },
  };
  const prisma = {
    $transaction: (work: (client: typeof tx) => unknown) => work(tx),
    rewardCycle: { findMany: vi.fn(), findUnique: vi.fn() },
    membership: { findFirst: vi.fn(), findMany: vi.fn() },
    organization: { findUnique: vi.fn() },
    rewardNomination: { findMany: vi.fn() },
    rewardWinner: { findMany: vi.fn() },
    rewardAwardCategory: { findMany: vi.fn() },
  };
  return { tx, prisma };
});

vi.mock("../../lib/prisma.js", () => ({
  Prisma: {
    TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" },
    PrismaClientKnownRequestError: class extends Error {},
  },
  prisma,
}));

vi.mock("../notifications/events/rewards.js", () => ({
  notifyNominationRemoved: vi.fn(),
  notifyNominationsOpen: vi.fn(),
  notifyNominationsReopened: vi.fn(),
  notifyVotesDropped: vi.fn(),
  notifyVotingOpen: vi.fn(),
  notifyVotingReopened: vi.fn(),
  notifyWinnersAnnounced: vi.fn(),
}));

import { notifyVotingReopened } from "../notifications/events/rewards.js";
import { myDashboard, reopenVoting } from "./reward-cycle.service.js";

const now = new Date("2026-10-10T10:00:00Z");
const closedCycle = {
  id: "c1",
  entityId: "o1",
  periodYear: 2026,
  periodMonth: 9,
  phase: "closed",
  nominationOpenedAt: new Date("2026-09-01T00:00:00Z"),
  nominationClosesAt: new Date("2026-09-15T00:00:00Z"),
  nominationClosedAt: new Date("2026-09-15T00:00:00Z"),
  votingOpenedAt: new Date("2026-09-16T00:00:00Z"),
  votingClosesAt: new Date("2026-09-30T00:00:00Z"),
  votingClosedAt: new Date("2026-09-30T00:00:00Z"),
  endedWithoutWinners: false,
  updatedAt: new Date("2026-09-30T00:00:00Z"),
};

const reopen = () =>
  reopenVoting({
    entityId: "o1",
    cycleId: "c1",
    actor: { membershipId: "hr", userId: "u-hr", name: "HR" },
    votingClosesAt: new Date("2026-10-20T10:00:00Z"),
    now,
  });

describe("reopenVoting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tx.$queryRaw.mockResolvedValue([{ id: "c1" }]);
    tx.rewardCycle.findUniqueOrThrow.mockResolvedValue(closedCycle);
    tx.rewardCycle.update.mockImplementation(async ({ data }) => ({ ...closedCycle, ...data }));
    tx.rewardGroupCitation.findMany.mockResolvedValue([]);
    tx.rewardVote.findMany.mockResolvedValue([]);
  });

  it("refuses to reopen an empty ballot and tells nobody", async () => {
    tx.rewardNomination.findMany.mockResolvedValue([]);
    await expect(reopen()).rejects.toMatchObject({ status: 409 });
    expect(tx.rewardCycle.update).not.toHaveBeenCalled();
    expect(notifyVotingReopened).not.toHaveBeenCalled();
  });

  it("refuses while a nominee's group citation is missing or out of date", async () => {
    tx.rewardNomination.findMany.mockResolvedValue([
      { nomineeMembershipId: "n1", updatedAt: new Date("2026-10-05T00:00:00Z") },
    ]);
    tx.rewardGroupCitation.findMany.mockResolvedValue([
      { nomineeMembershipId: "n1", updatedAt: new Date("2026-09-10T00:00:00Z") },
    ]);
    await expect(reopen()).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining("Update it first"),
    });
    expect(tx.rewardCycle.update).not.toHaveBeenCalled();
  });

  it("reopens a ready ballot and tells everyone", async () => {
    tx.rewardNomination.findMany.mockResolvedValue([
      { nomineeMembershipId: "n1", updatedAt: new Date("2026-09-05T00:00:00Z") },
    ]);
    tx.rewardGroupCitation.findMany.mockResolvedValue([
      { nomineeMembershipId: "n1", updatedAt: new Date("2026-09-10T00:00:00Z") },
    ]);
    const row = await reopen();
    expect(row.phase).toBe("voting");
    expect(notifyVotingReopened).toHaveBeenCalledOnce();
  });
});

describe("myDashboard entity isolation", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns only this entity's cycles and resolves winner people within that entity", async () => {
    const ownWinner = {
      id: "winner-own",
      entityId: "org-a",
      cycleId: "cycle-a",
      membershipId: "member-a",
      awardType: "employee_choice",
      voteCount: 3,
      finalCitation: "Recognized for great work.",
      announcedAt: new Date("2026-11-30T00:00:00Z"),
      createdAt: new Date("2026-11-30T00:00:00Z"),
    };
    const crossEntityWinner = {
      ...ownWinner,
      id: "winner-cross-entity",
      membershipId: "member-b",
    };
    const cycles = [
      {
        id: "cycle-a",
        entityId: "org-a",
        periodYear: 2026,
        periodMonth: 11,
        phase: "announced",
        winners: [ownWinner, crossEntityWinner],
      },
      {
        id: "cycle-b",
        entityId: "org-b",
        periodYear: 2026,
        periodMonth: 11,
        phase: "announced",
        winners: [{ ...ownWinner, id: "winner-org-b", entityId: "org-b", cycleId: "cycle-b" }],
      },
    ];
    const people = [
      {
        id: "member-a",
        user: { firstName: "Asha", lastName: "OrgA", avatarUrl: null },
        designation: null,
        department: null,
        organizationId: "org-a",
      },
      {
        id: "member-b",
        user: { firstName: "Bala", lastName: "OrgB", avatarUrl: null },
        designation: null,
        department: null,
        organizationId: "org-b",
      },
    ];

    prisma.rewardCycle.findMany.mockImplementation(async ({ where, select }: any) => {
      if (where.OR) return []; // No due cycles to promote.
      const scopedCycles = cycles.filter((cycle) => cycle.entityId === where.entityId);
      if (select?.periodYear) {
        return [...new Set(scopedCycles.map((cycle) => cycle.periodYear))].map((periodYear) => ({
          periodYear,
        }));
      }
      return scopedCycles.filter((cycle) => cycle.phase === where.phase);
    });
    prisma.rewardCycle.findUnique.mockResolvedValue(null);
    prisma.membership.findFirst.mockResolvedValue({
      id: "viewer-a",
      organizationId: "org-a",
      isEmployed: true,
      employmentStatus: "active",
    });
    prisma.membership.findMany.mockImplementation(async ({ where }: any) =>
      people.filter(
        (person) =>
          person.organizationId === where.organizationId && where.id.in.includes(person.id),
      ),
    );
    prisma.organization.findUnique.mockResolvedValue({ timezone: "UTC" });
    prisma.rewardNomination.findMany.mockResolvedValue([]);
    prisma.rewardWinner.findMany.mockResolvedValue([]);
    prisma.rewardAwardCategory.findMany.mockResolvedValue([]);

    const result = await myDashboard({
      entityId: "org-a",
      membershipId: "viewer-a",
      year: 2026,
      now: new Date("2026-12-01T00:00:00Z"),
    });

    expect(result.winners.map(({ cycle }) => cycle.id)).toEqual(["cycle-a"]);
    expect(result.winners[0].winners.map(({ person }) => person?.name ?? null)).toEqual([
      "Asha OrgA",
      null,
    ]);
    expect(prisma.rewardCycle.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ entityId: "org-a", phase: "announced" }),
      }),
    );
    expect(prisma.membership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org-a" }),
      }),
    );
  });
});
