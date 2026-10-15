import { beforeEach, describe, expect, it, vi } from "vitest";

const tx = {
  $queryRaw: vi.fn(),
  rewardCycle: { findUniqueOrThrow: vi.fn(), update: vi.fn() },
  rewardNomination: { findMany: vi.fn() },
  rewardGroupCitation: { findMany: vi.fn() },
  rewardVote: { findMany: vi.fn() },
  auditLog: { create: vi.fn() },
};

vi.mock("../../lib/prisma.js", () => ({
  Prisma: {
    TransactionIsolationLevel: { ReadCommitted: "ReadCommitted" },
    PrismaClientKnownRequestError: class extends Error {},
  },
  prisma: { $transaction: (work: (client: typeof tx) => unknown) => work(tx) },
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
import { reopenVoting } from "./reward-cycle.service.js";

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
