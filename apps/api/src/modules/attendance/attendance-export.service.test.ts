import { beforeEach, describe, expect, it, vi } from "vitest";

const { attendanceRecord } = vi.hoisted(() => ({ attendanceRecord: { findMany: vi.fn() } }));

vi.mock("../../lib/prisma.js", () => ({ prisma: { attendanceRecord } }));

import { listRecordsForExport } from "./attendance.service.js";

beforeEach(() => {
  vi.clearAllMocks();
  attendanceRecord.findMany.mockResolvedValue([]);
});

describe("listRecordsForExport", () => {
  it("applies organization, selected membership, and date filters before the existing export limit", async () => {
    await listRecordsForExport({
      organizationId: "org-1",
      membershipIds: ["member-1"],
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: "org-1",
          membershipId: { in: ["member-1"] },
          workDate: expect.objectContaining({ gte: expect.any(Date), lte: expect.any(Date) }),
        }),
        take: 10_000,
      }),
    );
  });

  it("returns an empty membership predicate for an unauthorized selection", async () => {
    await listRecordsForExport({ organizationId: "org-1", membershipIds: [] });
    expect(attendanceRecord.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: "org-1", membershipId: { in: [] } },
      }),
    );
  });
});
