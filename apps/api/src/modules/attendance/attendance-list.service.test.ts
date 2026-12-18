import { beforeEach, describe, expect, it, vi } from "vitest";

const { attendanceRecord, queryRaw } = vi.hoisted(() => ({
  attendanceRecord: { findMany: vi.fn(), count: vi.fn(), groupBy: vi.fn() },
  queryRaw: vi.fn(),
}));

vi.mock("../../lib/prisma.js", async () => ({
  Prisma: (await import("../../generated/prisma/client.js")).Prisma,
  prisma: { attendanceRecord, $queryRaw: queryRaw },
}));

import { listRecords } from "./attendance.service.js";

beforeEach(() => {
  vi.resetAllMocks();
  attendanceRecord.findMany.mockResolvedValue([]);
  attendanceRecord.count.mockResolvedValue(0);
  attendanceRecord.groupBy.mockResolvedValue([]);
});

describe("attendance history status totals", () => {
  it("keeps Present at 23 when Half Day is selected and finds no matching rows", async () => {
    attendanceRecord.groupBy.mockResolvedValue([{ status: "present", _count: { _all: 23 } }]);
    attendanceRecord.count.mockResolvedValueOnce(0).mockResolvedValueOnce(10);
    const result = await listRecords({
      organizationId: "org-1",
      membershipIds: ["member-1"],
      from: "2026-12-01",
      to: "2026-12-15",
      departmentId: "department-1",
      shiftTypeId: "shift-1",
      search: "Ada Lovelace",
      status: "half_day",
      includeStatusCounts: true,
      skip: 0,
      take: 10,
    });

    const scope = {
      organizationId: "org-1",
      membershipId: { in: ["member-1"] },
      workDate: { gte: new Date("2026-12-01"), lte: new Date("2026-12-15") },
      shiftTypeId: "shift-1",
      membership: {
        organizationId: "org-1",
        departmentId: "department-1",
        AND: [
          { OR: expect.arrayContaining([{ user: { firstName: { contains: "Ada" } } }]) },
          { OR: expect.arrayContaining([{ user: { lastName: { contains: "Lovelace" } } }]) },
        ],
      },
    };
    expect(attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ...scope, status: "half_day" }, skip: 0, take: 10 }),
    );
    expect(attendanceRecord.count).toHaveBeenCalledWith({
      where: { ...scope, status: "half_day" },
    });
    expect(attendanceRecord.groupBy).toHaveBeenCalledWith({
      by: ["status"],
      where: { ...scope, status: { in: ["present", "half_day", "on_leave"] } },
      _count: { _all: true },
    });
    expect(attendanceRecord.count).toHaveBeenCalledWith({
      where: { ...scope, checkIn: null, status: { not: "on_leave" } },
    });
    expect(result).toEqual({
      total: 0,
      rows: [],
      statusCounts: { present: 23, half_day: 0, on_leave: 0, not_checked_in: 10 },
    });
  });

  it("keeps an empty permission scope in summary queries on later pages", async () => {
    const result = await listRecords({
      organizationId: "org-1",
      membershipIds: [],
      includeStatusCounts: true,
      skip: 10,
      take: 10,
    });

    expect(attendanceRecord.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ organizationId: "org-1", membershipId: { in: [] } }),
      }),
    );
    expect(result.statusCounts).toEqual({
      present: 0,
      half_day: 0,
      on_leave: 0,
      not_checked_in: 0,
    });
  });

  it("skips summary queries for callers that only request records", async () => {
    const result = await listRecords({
      organizationId: "org-1",
      membershipIds: ["member-1"],
      skip: 0,
      take: 10,
    });

    expect(attendanceRecord.groupBy).not.toHaveBeenCalled();
    expect(attendanceRecord.count).toHaveBeenCalledTimes(1);
    expect(result.statusCounts).toBeUndefined();
  });
});

describe("attendance history sorted by first check-in", () => {
  it("returns successive pages in query order, including a blank check-in with its work date", async () => {
    const rows = [
      ...Array.from({ length: 9 }, (_, i) => ({
        id: String(i),
        checkIn: new Date(Date.UTC(2026, 11, 15, 8, i)),
      })),
      { id: "overnight", checkIn: new Date("2026-12-15T23:30:00Z") },
      { id: "leave", checkIn: null },
      { id: "next-morning", checkIn: new Date("2026-12-16T08:00:00Z") },
    ];
    const firstPage = rows.slice(0, 10);
    const secondPage = rows.slice(10);
    const selectIds = (records: typeof rows) => records.map(({ id }) => ({ id }));
    queryRaw
      .mockResolvedValueOnce(selectIds(firstPage))
      .mockResolvedValueOnce(selectIds(secondPage));
    attendanceRecord.findMany
      .mockResolvedValueOnce(firstPage.toReversed())
      .mockResolvedValueOnce(secondPage.toReversed());
    attendanceRecord.count.mockResolvedValue(rows.length);

    const scope = {
      organizationId: "org-1",
      membershipIds: ["member-1"],
      departmentId: "department-1",
      shiftTypeId: "shift-1",
      from: "2026-12-15",
      to: "2026-12-16",
      search: "Ada",
      sortBy: "first_check_in" as const,
      take: 10,
    };
    const first = await listRecords({ ...scope, skip: 0 });
    const second = await listRecords({ ...scope, skip: 10 });

    expect(first.rows).toEqual(firstPage);
    expect(second.rows).toEqual(secondPage);
    expect(first.total).toBe(12);
    expect(second.total).toBe(12);

    for (const [index, offset] of [0, 10].entries()) {
      const query = queryRaw.mock.calls[index]![0];
      expect(query.sql).toContain(
        "ORDER BY a.workDate DESC, COALESCE(a.checkIn, a.workDate) ASC, a.membershipId ASC, a.id ASC",
      );
      expect(query.sql).toContain("LIMIT 10 OFFSET " + offset);
      expect(query.sql).toContain("a.organizationId = ?");
      expect(query.sql).toContain("a.membershipId IN (?)");
      expect(query.sql).toContain("m.departmentId = ?");
      expect(query.values).toEqual([
        "org-1",
        "member-1",
        "2026-12-15",
        "2026-12-16",
        "shift-1",
        "department-1",
        "%Ada%",
        "%Ada%",
        "%Ada%",
        "%Ada%",
      ]);
    }
  });

  it("does not query for sorted IDs when access scope is empty", async () => {
    const result = await listRecords({
      organizationId: "org-1",
      membershipIds: [],
      sortBy: "first_check_in",
      skip: 0,
      take: 10,
    });

    expect(result.rows).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });
});
