import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/prisma.js", () => ({
  prisma: {
    biometricDevice: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      create: vi.fn(),
    },
    biometricUserMapping: {
      findMany: vi.fn(),
      upsert: vi.fn(),
      delete: vi.fn(),
    },
    biometricPunch: {
      upsert: vi.fn(),
      findMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    biometricSettings: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    membership: {
      findMany: vi.fn(),
    },
    attendanceRecord: {
      findUnique: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    attendanceSegment: {
      findMany: vi.fn(),
      createMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => {
      const tx = {
        biometricPunch: {
          findMany: vi.fn().mockResolvedValue([]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        attendanceRecord: {
          findUnique: vi.fn().mockResolvedValue(null),
          create: vi
            .fn()
            .mockImplementation(({ data }: any) => ({ id: "rec-1", ...data, segments: [] })),
          update: vi.fn().mockImplementation(({ data }: any) => ({ id: "rec-1", ...data })),
        },
        attendanceSegment: {
          findMany: vi.fn().mockResolvedValue([]),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
      };
      return cb(tx);
    }),
  },
}));

vi.mock("../attendance-day-engine.js", () => ({
  recomputeAttendanceRange: vi.fn().mockResolvedValue(undefined),
  todayInTimeZone: vi.fn().mockReturnValue("2026-11-02"),
}));

import { prisma } from "../../../lib/prisma.js";
import {
  autoMatchUnmappedUsers,
  getDeviceBySerialNumber,
  recordDeviceHeartbeat,
  recordRawPunches,
} from "./biometric.service.js";

describe("biometric.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("getDeviceBySerialNumber", () => {
    it("looks up device with trimmed serial number", async () => {
      (prisma.biometricDevice.findUnique as any).mockResolvedValue({
        id: "dev-1",
        serialNumber: "CQZ7232860416",
        timezone: "Asia/Kolkata",
      });

      const device = await getDeviceBySerialNumber("  CQZ7232860416  ");
      expect(prisma.biometricDevice.findUnique).toHaveBeenCalledWith({
        where: { serialNumber: "CQZ7232860416" },
        include: expect.any(Object),
      });
      expect(device?.id).toBe("dev-1");
    });
  });

  describe("recordDeviceHeartbeat", () => {
    it("updates status to online and sets lastSeenAt", async () => {
      (prisma.biometricDevice.updateMany as any).mockResolvedValue({ count: 1 });

      await recordDeviceHeartbeat("CQZ7232860416", "192.168.0.7");
      expect(prisma.biometricDevice.updateMany).toHaveBeenCalledWith({
        where: { serialNumber: "CQZ7232860416" },
        data: expect.objectContaining({
          status: "online",
          ipAddress: "192.168.0.7",
          lastSeenAt: expect.any(Date),
        }),
      });
    });
  });

  describe("recordRawPunches", () => {
    it("deduplicates raw punches and updates device lastPunchAt", async () => {
      const device = {
        id: "dev-1",
        organizationId: "org-1",
        timezone: "Asia/Kolkata",
      };
      const punchTime = new Date("2026-11-02T09:28:19Z");
      const punches = [
        {
          deviceUserId: "183TBP",
          deviceLocalTime: "2026-11-02 14:58:19",
          punchedAt: punchTime,
          inOutMode: 0,
          verifyMode: 1,
          workCode: "0",
          rawLine: "183TBP\t2026-11-02 14:58:19\t0\t1\t0",
        },
      ];

      (prisma.biometricPunch.upsert as any).mockResolvedValue({ id: "punch-1" });
      (prisma.biometricDevice.update as any).mockResolvedValue({ id: "dev-1" });

      const result = await recordRawPunches(device, punches);
      expect(result.insertedCount).toBe(1);
      expect(prisma.biometricPunch.upsert).toHaveBeenCalledWith({
        where: { dedupeKey: "dev-1:183TBP:2026-11-02 14:58:19" },
        create: expect.objectContaining({
          organizationId: "org-1",
          deviceId: "dev-1",
          deviceUserId: "183TBP",
          status: "pending",
        }),
        update: {},
      });
      expect(prisma.biometricDevice.update).toHaveBeenCalledWith({
        where: { id: "dev-1" },
        data: expect.objectContaining({
          lastPunchAt: punchTime,
          status: "online",
        }),
      });
    });
  });

  describe("autoMatchUnmappedUsers", () => {
    it("auto-matches device user ID against employeeNumber case-insensitively", async () => {
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceUserId: "183TBP" }]);
      (prisma.membership.findMany as any).mockResolvedValue([
        {
          id: "mem-183",
          employeeNumber: "183tbp",
          biometricId: null,
        },
      ]);
      (prisma.biometricUserMapping.upsert as any).mockResolvedValue({ id: "map-1" });
      (prisma.biometricPunch.updateMany as any).mockResolvedValue({ count: 3 });

      const count = await autoMatchUnmappedUsers("org-1");
      expect(count).toBe(1);
      expect(prisma.biometricUserMapping.upsert).toHaveBeenCalledWith({
        where: {
          organizationId_deviceUserId: {
            organizationId: "org-1",
            deviceUserId: "183TBP",
          },
        },
        create: {
          organizationId: "org-1",
          deviceUserId: "183TBP",
          membershipId: "mem-183",
        },
        update: {
          membershipId: "mem-183",
        },
      });
      expect(prisma.biometricPunch.updateMany).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          deviceUserId: "183TBP",
          status: "unmatched",
        },
        data: {
          membershipId: "mem-183",
          status: "pending",
        },
      });
    });
  });
});
