import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockCollect } = vi.hoisted(() => ({
  mockPrisma: {
    requestIndex: {
      upsert: vi.fn(),
      deleteMany: vi.fn(),
    },
  },
  mockCollect: vi.fn(),
}));

vi.mock("../../lib/prisma.js", () => ({
  prisma: mockPrisma,
}));

vi.mock("./employee-requests.service.js", () => ({
  collectUnifiedRequests: mockCollect,
}));

import {
  backfillRequestIndex,
  reindexRequestSource,
  reindexRequestSources,
  withRequestIndex,
} from "./request-index.js";

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.requestIndex.upsert.mockResolvedValue({});
  mockPrisma.requestIndex.deleteMany.mockResolvedValue({ count: 0 });
});

describe("request-index", () => {
  describe("reindexRequestSources", () => {
    it("skips execution when no valid ids are provided", async () => {
      await reindexRequestSources("org-1", "service_request", [null, undefined]);
      expect(mockCollect).not.toHaveBeenCalled();
      expect(mockPrisma.requestIndex.upsert).not.toHaveBeenCalled();
    });

    it("maps unified request item and upserts into requestIndex", async () => {
      const sampleItem = {
        id: "sr-1",
        sourceType: "service_request" as const,
        sourceId: "sr-1",
        membershipId: "mem-1",
        assignedToMembershipId: "rev-1",
        reference: "REQ-2026-00001",
        category: "hr_admin" as const,
        categoryLabel: "HR Administration",
        requestTypeLabel: "Employment Verification Letter",
        commonStatus: "pending" as const,
        nativeStatus: "pending",
        displayStatus: "Pending",
        submittedAt: "2026-11-10T10:00:00.000Z",
        updatedAt: "2026-11-10T10:00:00.000Z",
      };

      mockCollect.mockResolvedValueOnce([sampleItem]);

      await reindexRequestSources("org-1", "service_request", ["sr-1"]);

      expect(mockCollect).toHaveBeenCalledWith({
        organizationId: "org-1",
        sourceIds: { service_request: ["sr-1"] },
        db: mockPrisma,
      });

      expect(mockPrisma.requestIndex.upsert).toHaveBeenCalledWith({
        where: {
          sourceType_sourceId: {
            sourceType: "service_request",
            sourceId: "sr-1",
          },
        },
        create: {
          organizationId: "org-1",
          sourceType: "service_request",
          sourceId: "sr-1",
          reference: "REQ-2026-00001",
          membershipId: "mem-1",
          category: "hr_admin",
          requestTypeLabel: "Employment Verification Letter",
          commonStatus: "pending",
          nativeStatus: "pending",
          assignedToMembershipId: "rev-1",
          submittedAt: new Date("2026-11-10T10:00:00.000Z"),
        },
        update: {
          reference: "REQ-2026-00001",
          category: "hr_admin",
          requestTypeLabel: "Employment Verification Letter",
          commonStatus: "pending",
          nativeStatus: "pending",
          assignedToMembershipId: "rev-1",
        },
      });

      expect(mockPrisma.requestIndex.deleteMany).not.toHaveBeenCalled();
    });

    it("deletes records from index that no longer exist", async () => {
      mockCollect.mockResolvedValueOnce([]); // Nothing returned for sr-deleted

      await reindexRequestSources("org-1", "service_request", ["sr-deleted"]);

      expect(mockPrisma.requestIndex.deleteMany).toHaveBeenCalledWith({
        where: {
          sourceType: "service_request",
          sourceId: { in: ["sr-deleted"] },
        },
      });
    });

    it("does not throw on database errors (resilient/non-blocking)", async () => {
      mockCollect.mockRejectedValueOnce(new Error("Database connection dropped"));

      await expect(
        reindexRequestSources("org-1", "service_request", ["sr-1"]),
      ).resolves.toBeUndefined();
    });

    it("reindexRequestSource delegates single id", async () => {
      mockCollect.mockResolvedValueOnce([]);
      await reindexRequestSource("org-1", "leave", "leave-1");
      expect(mockCollect).toHaveBeenCalledWith({
        organizationId: "org-1",
        sourceIds: { leave: ["leave-1"] },
        db: mockPrisma,
      });
    });
  });

  describe("withRequestIndex", () => {
    it("wraps service write, returns result, and triggers reindex on returned record", async () => {
      mockCollect.mockResolvedValueOnce([]);

      const mockServiceFn = vi.fn().mockResolvedValue({
        id: "leave-99",
        organizationId: "org-42",
        status: "approved",
      });

      const wrapped = withRequestIndex("leave", mockServiceFn);

      const result = await wrapped({ organizationId: "org-42", leaveId: "leave-99" });

      expect(result).toEqual({
        id: "leave-99",
        organizationId: "org-42",
        status: "approved",
      });
      expect(mockServiceFn).toHaveBeenCalledWith({
        organizationId: "org-42",
        leaveId: "leave-99",
      });

      // Wait a tick for the async fire-and-forget reindex
      await new Promise((r) => setTimeout(r, 10));
      expect(mockCollect).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: "org-42",
          sourceIds: { leave: ["leave-99"] },
        }),
      );
    });

    it("supports custom target extraction function", async () => {
      mockCollect.mockResolvedValueOnce([]);

      const mockServiceFn = vi.fn().mockResolvedValue({ count: 1 });
      const customTarget = () => ({
        organizationId: "org-custom",
        ids: ["custom-id-1", "custom-id-2"],
      });

      const wrapped = withRequestIndex("comp_off", mockServiceFn, customTarget);

      await wrapped("param1", "param2");

      await new Promise((r) => setTimeout(r, 10));
      expect(mockCollect).toHaveBeenCalledWith(
        expect.objectContaining({
          organizationId: "org-custom",
          sourceIds: { comp_off: ["custom-id-1", "custom-id-2"] },
        }),
      );
    });
  });

  describe("backfillRequestIndex", () => {
    it("collects items and writes rows returning total count", async () => {
      const items = [
        {
          id: "item-1",
          sourceType: "leave" as const,
          sourceId: "item-1",
          membershipId: "mem-1",
          assignedToMembershipId: null,
          reference: "LV-001",
          category: "leave" as const,
          categoryLabel: "Leave",
          requestTypeLabel: "Annual Leave",
          commonStatus: "approved" as const,
          nativeStatus: "approved",
          displayStatus: "Approved",
          submittedAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ];

      mockCollect.mockResolvedValueOnce(items);

      const count = await backfillRequestIndex("org-backfill");

      expect(count).toBe(1);
      expect(mockCollect).toHaveBeenCalledWith({
        organizationId: "org-backfill",
        since: undefined,
      });
      expect(mockPrisma.requestIndex.upsert).toHaveBeenCalledTimes(1);
    });
  });
});
