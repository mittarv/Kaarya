import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./prisma.js", () => ({ prisma: {} }));

const {
  earlierEmploymentsFrom,
  employmentScope,
  firstDayHere,
  isMoveEnd,
  loadEarlierEmployment,
  loadEarlierEmployments,
} = await import("./employment-history.js");

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const move = (from: string, to: string, on: string) => ({
  fromMembershipId: `m-${from}`,
  fromOrganizationId: from,
  toMembershipId: `m-${to}`,
  toOrganizationId: to,
  effectiveOn: day(on),
  fromOrganization: { name: `Entity ${from}` },
});
const seen = (moves: ReturnType<typeof move>[], entity: string) =>
  earlierEmploymentsFrom(moves, { id: `m-${entity}`, organizationId: entity }).map((period) => [
    period.organizationId,
    period.before.toISOString().slice(0, 10),
  ]);

describe("earlierEmploymentsFrom", () => {
  it("gives nothing for someone who never moved", () => {
    expect(seen([], "A")).toEqual([]);
  });

  it("shows A in B up to the move, and nothing of B in A", () => {
    const moves = [move("A", "B", "2026-06-01")];
    expect(seen(moves, "B")).toEqual([["A", "2026-06-01"]]);
    expect(seen(moves, "A")).toEqual([]);
  });

  it("shows B in A only once the person is back, and never lists the entity itself", () => {
    const moves = [move("A", "B", "2026-06-01"), move("B", "A", "2026-09-01")];
    expect(seen(moves, "A")).toEqual([["B", "2026-09-01"]]);
    expect(seen(moves, "B")).toEqual([["A", "2026-06-01"]]);
  });

  it("carries A and B into C, newest first, and leaves B seeing only A", () => {
    const moves = [move("A", "B", "2026-06-01"), move("B", "C", "2026-09-01")];
    expect(seen(moves, "C")).toEqual([
      ["B", "2026-09-01"],
      ["A", "2026-06-01"],
    ]);
    expect(seen(moves, "B")).toEqual([["A", "2026-06-01"]]);
    expect(seen(moves, "A")).toEqual([]);
  });

  it("does not follow a move that happened after the person left that entity", () => {
    // A to B, B to C, and later C back to B. C must not see what B did after September.
    const moves = [
      move("A", "B", "2026-06-01"),
      move("B", "C", "2026-09-01"),
      move("C", "B", "2026-11-01"),
    ];
    expect(seen(moves, "C")).toEqual([
      ["B", "2026-09-01"],
      ["A", "2026-06-01"],
    ]);
    expect(seen(moves, "B")).toEqual([
      ["C", "2026-11-01"],
      ["A", "2026-06-01"],
    ]);
  });
});

describe("loadEarlierEmployments", () => {
  const db = {
    membership: { findMany: vi.fn() },
    employeeMove: { findMany: vi.fn() },
  };
  beforeEach(() => vi.resetAllMocks());

  it("only starts from memberships of the signed-in entity", async () => {
    db.membership.findMany.mockResolvedValue([]);
    expect(await loadEarlierEmployment(db as never, "B", "m-of-another-entity")).toEqual([]);
    expect(db.membership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: ["m-of-another-entity"] }, organizationId: "B" },
      }),
    );
    expect(db.employeeMove.findMany).not.toHaveBeenCalled();
  });

  it("keeps two people apart", async () => {
    db.membership.findMany.mockResolvedValue([
      { id: "m-B", userId: "u1", organizationId: "B" },
      { id: "m-other", userId: "u2", organizationId: "B" },
    ]);
    db.employeeMove.findMany.mockResolvedValue([move("A", "B", "2026-06-01")]);
    const map = await loadEarlierEmployments(db as never, "B", ["m-B", "m-other"]);
    expect(map.get("m-B")).toHaveLength(1);
    expect(map.has("m-other")).toBe(false);
  });
});

describe("employmentScope", () => {
  it("is the entity's own rows when there is no history", () => {
    expect(employmentScope({ organizationId: "B", membershipId: "m-B" }, [], (row) => row)).toEqual(
      { organizationId: "B", membershipId: "m-B" },
    );
  });

  it("bounds each earlier entity by its end date", () => {
    const [period] = earlierEmploymentsFrom([move("A", "B", "2026-06-01")], {
      id: "m-B",
      organizationId: "B",
    });
    const scope = employmentScope(
      { organizationId: "B", membershipId: "m-B" },
      [period!],
      ({ organizationId, membershipId }, before) => ({
        entityId: organizationId,
        membershipId,
        ...(before ? { expenseDate: { lt: before } } : {}),
      }),
    );
    expect(scope).toEqual({
      OR: [
        { entityId: "B", membershipId: "m-B" },
        { entityId: "A", membershipId: "m-A", expenseDate: { lt: day("2026-06-01") } },
      ],
    });
  });
});

describe("isMoveEnd", () => {
  const moves = [{ fromMembershipId: "m-A", effectiveOn: day("2026-06-01") }];
  it("is true only for the stint that ended the day before a move", () => {
    expect(isMoveEnd(moves, "m-A", "2026-05-31")).toBe(true);
    expect(isMoveEnd(moves, "m-A", "2026-04-30")).toBe(false);
    expect(isMoveEnd(moves, "m-B", "2026-05-31")).toBe(false);
    expect(isMoveEnd(moves, "m-A", null)).toBe(false);
  });
});

describe("firstDayHere", () => {
  const joinedOn = day("2024-01-10");
  const movesIn = [{ effectiveOn: day("2026-06-01") }];

  it("is the joining date for someone who never moved", () => {
    expect(firstDayHere({ joinedOn, movesIn: [], employmentStints: [] })).toEqual(joinedOn);
  });

  it("is the move date for someone who moved in, whose joining date is from the earlier entity", () => {
    expect(firstDayHere({ joinedOn, movesIn })).toEqual(day("2026-06-01"));
  });

  it("is the joining date for someone who worked here, left and moved back", () => {
    const employmentStints = [{ endedOn: day("2025-03-31") }];
    expect(firstDayHere({ joinedOn, movesIn, employmentStints })).toEqual(joinedOn);
  });
});
