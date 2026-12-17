import { afterEach, describe, expect, it, vi } from "vitest";
import { toDate } from "../../lib/date-only.js";
import { prisma } from "../../lib/prisma.js";
import { buildMeDashboard } from "./me-dashboard.js";

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    organization: { findUnique: vi.fn().mockResolvedValue({ timezone: "Asia/Kolkata" }) },
    membership: {
      findFirst: vi.fn().mockResolvedValue({ departmentId: "dept-1" }),
      findMany: vi.fn().mockResolvedValue([]),
    },
    appNotification: { findMany: vi.fn().mockResolvedValue([]) },
    announcement: { findMany: vi.fn().mockResolvedValue([]) },
    employeeType: { findMany: vi.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: vi.fn() },
    $queryRaw: vi.fn().mockResolvedValue([]),
  },
  Prisma: {},
}));

vi.mock("../knowledge/knowledge.service.js", () => ({
  activePublishedAnnouncementWhere: vi.fn(),
  promoteDueAnnouncements: vi.fn(),
}));

describe("On Leave This Week", () => {
  afterEach(() => vi.useRealTimers());

  it("includes today and the rest of the entity's current week across a UTC date boundary", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T20:00:00Z")); // Thursday in the entity.
    const makeLeave = (id: string, start: string, end: string) => ({
      startDate: toDate(start),
      endDate: toDate(end),
      membershipId: id,
      membership: { user: { firstName: "Test", lastName: id } },
    });
    const leave = [
      makeLeave("previous-week", "2026-12-11", "2026-12-13"),
      makeLeave("earlier-this-week", "2026-12-14", "2026-12-16"),
      makeLeave("today", "2026-12-15", "2026-12-18"),
      makeLeave("weekend", "2026-12-20", "2026-12-23"),
      makeLeave("next-week", "2026-12-21", "2026-12-21"),
    ];
    vi.mocked(prisma.leaveRequest.findMany).mockResolvedValue(leave as never);

    const result = await buildMeDashboard("org-1", "user-1");

    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: "org-1",
          membership: { organizationId: "org-1", departmentId: "dept-1" },
          status: "approved",
          startDate: { lte: toDate("2026-12-20") },
          endDate: { gte: toDate("2026-12-17") },
        },
      }),
    );
    expect(result.onLeave.map(({ date, membershipId }) => [date, membershipId])).toEqual([
      ["2026-12-17", "today"],
      ["2026-12-18", "today"],
      ["2026-12-20", "weekend"],
    ]);
  });
});
