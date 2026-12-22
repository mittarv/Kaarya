import { beforeEach, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({
  db: { leaveRequest: { count: vi.fn(), findMany: vi.fn() } },
}));
vi.mock("../../lib/prisma.js", () => ({ prisma: db }));

import { summarizeRequests } from "./leave.service.js";

beforeEach(() => vi.clearAllMocks());

it("counts every matching request and sums approved days, including half days", async () => {
  db.leaveRequest.count.mockResolvedValue(1205);
  db.leaveRequest.findMany.mockResolvedValue([
    { dayCount: "2" },
    { dayCount: "0.5" },
    { dayCount: "not-a-number" },
  ]);

  const summary = await summarizeRequests({
    organizationId: "org-1",
    membershipIds: ["emp-1"],
    status: "rejected",
  });

  expect(summary).toEqual({ total: 1205, approvedDays: 2.5 });
  const where = { organizationId: "org-1", membershipId: { in: ["emp-1"] }, status: "rejected" };
  expect(db.leaveRequest.count).toHaveBeenCalledWith({ where });
  // Approved days keep the caller's filters, so a rejected-only view sums to nothing.
  expect(db.leaveRequest.findMany).toHaveBeenCalledWith({
    where: { AND: [where, { status: "approved" }] },
    select: { dayCount: true },
  });
});
