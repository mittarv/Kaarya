import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/prisma.js", () => ({
  prisma: {
    biometricDevice: {
      findUnique: vi.fn(),
      findFirst: vi.fn(),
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
    biometricDeviceCommand: {
      findMany: vi.fn(),
      create: vi.fn(),
      updateMany: vi.fn(),
    },
    biometricSettings: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
    },
    membership: {
      findFirst: vi.fn(),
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
    leaveRequest: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => {
      const tx = {
        biometricPunch: {
          findMany: vi.fn().mockResolvedValue([]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          upsert: vi.fn().mockResolvedValue({ id: "punch-1" }),
        },
        biometricDevice: {
          update: vi.fn().mockResolvedValue({ id: "dev-1" }),
        },
        biometricUserMapping: {
          upsert: vi.fn().mockResolvedValue({ id: "map-1" }),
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
        leaveRequest: {
          findFirst: vi.fn().mockResolvedValue(null),
        },
      };
      return cb(tx);
    }),
  },
}));

vi.mock("../../../lib/payroll-lock.js", () => ({
  assertPayrollUnlockedForDates: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../attendance-day-engine.js", () => ({
  recomputeAttendanceRange: vi.fn().mockResolvedValue(undefined),
}));

import { prisma } from "../../../lib/prisma.js";
import { assertPayrollUnlockedForDates } from "../../../lib/payroll-lock.js";
import { HttpError } from "../../../lib/http.js";
import { startOfDayInTimeZone, endOfDayInTimeZone } from "../../../lib/date-only.js";
import {
  autoMatchUnmappedUsers,
  getDeviceBySerialNumber,
  mapUnmatchedUser,
  pairDailyEventsIntoSegments,
  processPendingPunches,
  queueDeviceUserNameSync,
  recordDeviceHeartbeat,
  recordRawPunches,
  resolveAutoMatchMembership,
  takePendingDeviceCommands,
  type DailyPunchEvent,
} from "./biometric.service.js";

describe("biometric.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("pairDailyEventsIntoSegments (Chronological Worker Engine)", () => {
    it("handles Case 1: Web-only day (preserves web segments)", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-02T09:00:00Z"), direction: "in", source: "web" },
        { punchedAt: new Date("2026-11-02T18:00:00Z"), direction: "out", source: "web" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "device");
      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-02T09:00:00Z"),
        checkOut: new Date("2026-11-02T18:00:00Z"),
        source: "web",
      });
    });

    it("handles Case 2: Bio-only day", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-02T09:15:00Z"), direction: "in", source: "biometric" },
        { punchedAt: new Date("2026-11-02T17:45:00Z"), direction: "out", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "device");
      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-02T09:15:00Z"),
        checkOut: new Date("2026-11-02T17:45:00Z"),
        source: "biometric",
      });
    });

    it("handles Case 3: Mixed day (Web In, Bio Out)", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-02T09:00:00Z"), direction: "in", source: "web" },
        { punchedAt: new Date("2026-11-02T18:00:00Z"), direction: "out", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "device");
      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-02T09:00:00Z"),
        checkOut: new Date("2026-11-02T18:00:00Z"),
        source: "mixed",
      });
    });

    it("handles Case 4: Mixed day (Bio In, Web Out)", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-02T09:00:00Z"), direction: "in", source: "biometric" },
        { punchedAt: new Date("2026-11-02T18:00:00Z"), direction: "out", source: "web" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "device");
      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-02T09:00:00Z"),
        checkOut: new Date("2026-11-02T18:00:00Z"),
        source: "mixed",
      });
    });

    it("handles Case 5: Multiple sessions (Web In/Out, then Bio In/Out)", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-02T09:00:00Z"), direction: "in", source: "web" },
        { punchedAt: new Date("2026-11-02T13:00:00Z"), direction: "out", source: "web" },
        { punchedAt: new Date("2026-11-02T14:00:00Z"), direction: "in", source: "biometric" },
        { punchedAt: new Date("2026-11-02T18:00:00Z"), direction: "out", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "device");
      expect(segments).toHaveLength(2);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-02T09:00:00Z"),
        checkOut: new Date("2026-11-02T13:00:00Z"),
        source: "web",
      });
      expect(segments[1]).toMatchObject({
        checkIn: new Date("2026-11-02T14:00:00Z"),
        checkOut: new Date("2026-11-02T18:00:00Z"),
        source: "biometric",
      });
    });

    it("handles Case 6: Odd open punch (leaves session active)", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-02T09:00:00Z"), direction: "in", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "device");
      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-02T09:00:00Z"),
        checkOut: null,
        source: "biometric",
      });
    });

    it("handles Case 7: Toggle pairing mode", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-02T09:00:00Z"), direction: "unknown", source: "biometric" },
        { punchedAt: new Date("2026-11-02T13:00:00Z"), direction: "unknown", source: "biometric" },
        { punchedAt: new Date("2026-11-02T14:00:00Z"), direction: "unknown", source: "biometric" },
        { punchedAt: new Date("2026-11-02T18:00:00Z"), direction: "unknown", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "toggle");
      expect(segments).toHaveLength(2);
      expect(segments[0].checkOut).toEqual(new Date("2026-11-02T13:00:00Z"));
      expect(segments[1].checkOut).toEqual(new Date("2026-11-02T18:00:00Z"));
    });

    it("handles Case 7b: third toggle punch re-opens check-in after checkout", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-20T04:29:37Z"), direction: "unknown", source: "biometric" },
        { punchedAt: new Date("2026-11-20T05:52:08Z"), direction: "unknown", source: "biometric" },
        { punchedAt: new Date("2026-11-20T05:58:49Z"), direction: "unknown", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "toggle");
      expect(segments).toHaveLength(2);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-20T04:29:37Z"),
        checkOut: new Date("2026-11-20T05:52:08Z"),
      });
      expect(segments[1]).toMatchObject({
        checkIn: new Date("2026-11-20T05:58:49Z"),
        checkOut: null,
      });
    });

    it("opens a session for orphan OUT instead of fake same-time check-out", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-20T04:29:37Z"), direction: "out", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events, "device");
      expect(segments).toHaveLength(1);
      expect(segments[0]).toMatchObject({
        checkIn: new Date("2026-11-20T04:29:37Z"),
        checkOut: null,
        source: "biometric",
      });
    });

    it("defaults to toggle pairing when mode is omitted", () => {
      const events: DailyPunchEvent[] = [
        { punchedAt: new Date("2026-11-20T04:29:37Z"), direction: "unknown", source: "biometric" },
      ];
      const segments = pairDailyEventsIntoSegments(events);
      expect(segments).toHaveLength(1);
      expect(segments[0]?.checkOut).toBeNull();
    });
  });

  describe("getDeviceBySerialNumber", () => {
    it("looks up device with trimmed serial number", async () => {
      (prisma.biometricDevice.findMany as any).mockResolvedValue([
        {
          id: "dev-1",
          serialNumber: "CQZ7232860416",
          timezone: "Asia/Kolkata",
          status: "online",
          organization: { modules: [{ enabled: true }] },
        },
      ]);

      const device = await getDeviceBySerialNumber("  CQZ7232860416  ");
      expect(prisma.biometricDevice.findMany).toHaveBeenCalledWith({
        where: { serialNumber: "CQZ7232860416" },
        orderBy: { createdAt: "asc" },
        include: expect.any(Object),
      });
      expect(device?.id).toBe("dev-1");
    });

    it("uses an enabled organization when another registration is disabled", async () => {
      (prisma.biometricDevice.findMany as any).mockResolvedValue([
        { id: "dev-1", status: "disabled", organization: { modules: [{ enabled: true }] } },
        { id: "dev-2", status: "online", organization: { modules: [{ enabled: true }] } },
      ]);
      expect((await getDeviceBySerialNumber("SN-1"))?.id).toBe("dev-2");
    });
  });

  describe("recordDeviceHeartbeat", () => {
    it("updates status to online and sets lastSeenAt for non-disabled devices", async () => {
      (prisma.biometricDevice.updateMany as any).mockResolvedValue({ count: 1 });

      await recordDeviceHeartbeat("CQZ7232860416", "192.168.0.7");
      expect(prisma.biometricDevice.updateMany).toHaveBeenCalledWith({
        where: { serialNumber: "CQZ7232860416", status: { not: "disabled" } },
        data: expect.objectContaining({
          status: "online",
          ipAddress: "192.168.0.7",
          lastSeenAt: expect.any(Date),
        }),
      });
    });

    it("excludes disabled devices so disabling survives polling from getrequest/devicecmd", async () => {
      (prisma.biometricDevice.updateMany as any).mockResolvedValue({ count: 0 });

      await recordDeviceHeartbeat("CQZ-DISABLED", "192.168.0.7");
      expect(prisma.biometricDevice.updateMany).toHaveBeenCalledWith({
        where: { serialNumber: "CQZ-DISABLED", status: { not: "disabled" } },
        data: expect.any(Object),
      });
    });
  });

  describe("recordRawPunches", () => {
    it("transacts raw punches and advances durable attlogStamp", async () => {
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

      const result = await recordRawPunches(device, punches, "1794567890");
      expect(result.insertedCount).toBe(1);
      expect(prisma.$transaction).toHaveBeenCalled();
    });

    it("stores one upload under each organization registration before committing", async () => {
      const upsert = vi.fn().mockResolvedValue({ id: "punch-1" });
      const update = vi.fn().mockResolvedValue({});
      (prisma.$transaction as any).mockImplementation((callback: (tx: any) => Promise<any>) =>
        callback({ biometricPunch: { upsert }, biometricDevice: { update } }),
      );
      const devices = [
        { id: "dev-1", organizationId: "org-1", timezone: "Asia/Kolkata" },
        { id: "dev-2", organizationId: "org-2", timezone: "Asia/Kolkata" },
      ];
      const punches = [
        {
          deviceUserId: "101",
          deviceLocalTime: "2026-11-02 09:00:00",
          punchedAt: new Date("2026-11-02T03:30:00Z"),
          inOutMode: 0,
          verifyMode: 1,
          workCode: "0",
          rawLine: "101\t2026-11-02 09:00:00\t0\t1\t0",
        },
      ];

      await expect(recordRawPunches(devices, punches, "stamp-1")).resolves.toEqual({
        insertedCount: 2,
        totalReceived: 2,
      });
      expect(upsert.mock.calls.map(([arg]) => arg.create.organizationId)).toEqual([
        "org-1",
        "org-2",
      ]);
      expect(upsert.mock.calls.map(([arg]) => arg.create.deviceId)).toEqual(["dev-1", "dev-2"]);
      expect(update).toHaveBeenCalledTimes(2);
    });
  });

  describe("autoMatchUnmappedUsers", () => {
    it("auto-matches clean numeric employee number (e.g. 101)", async () => {
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceUserId: "101" }]);
      (prisma.membership.findMany as any).mockResolvedValue([
        {
          id: "mem-101",
          employeeNumber: "101",
          biometricId: null,
        },
      ]);
      (prisma.biometricUserMapping.upsert as any).mockResolvedValue({ id: "map-1" });
      (prisma.biometricPunch.updateMany as any).mockResolvedValue({ count: 1 });

      const count = await autoMatchUnmappedUsers("org-1");
      expect(count).toBe(1);
      expect(prisma.biometricUserMapping.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ deviceUserId: "101", membershipId: "mem-101" }),
        }),
      );
    });

    it("auto-matches alphanumeric device IDs when employee number matches exactly (e.g. 183TBP)", async () => {
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceUserId: "183TBP" }]);
      (prisma.membership.findMany as any).mockResolvedValue([
        {
          id: "mem-183",
          employeeNumber: "183tbp",
          biometricId: null,
        },
      ]);
      (prisma.biometricUserMapping.upsert as any).mockResolvedValue({ id: "map-183" });
      (prisma.biometricPunch.updateMany as any).mockResolvedValue({ count: 1 });

      const count = await autoMatchUnmappedUsers("org-1");
      expect(count).toBe(1);
      expect(prisma.biometricUserMapping.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ deviceUserId: "183TBP", membershipId: "mem-183" }),
        }),
      );
    });

    it("does NOT auto-match partial employee numbers (e.g. 183 vs 183TBP)", async () => {
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceUserId: "183" }]);
      (prisma.membership.findMany as any).mockResolvedValue([
        {
          id: "mem-183",
          employeeNumber: "183TBP",
          biometricId: null,
        },
      ]);

      const count = await autoMatchUnmappedUsers("org-1");
      expect(count).toBe(0);
      expect(prisma.biometricUserMapping.upsert).not.toHaveBeenCalled();
    });

    it("matches alphanumeric ID when explicit biometricId is set on membership", async () => {
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceUserId: "183TBP" }]);
      (prisma.membership.findMany as any).mockResolvedValue([
        {
          id: "mem-183",
          employeeNumber: "EMP-042",
          biometricId: "183TBP",
        },
      ]);

      const count = await autoMatchUnmappedUsers("org-1");
      expect(count).toBe(1);
      expect(prisma.biometricUserMapping.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ deviceUserId: "183TBP", membershipId: "mem-183" }),
        }),
      );
    });

    it("prefers explicit biometricId over another employee's matching employee number", async () => {
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceUserId: "183TBP" }]);
      (prisma.membership.findMany as any).mockResolvedValue([
        {
          id: "mem-number",
          employeeNumber: "183TBP",
          biometricId: null,
        },
        {
          id: "mem-biometric",
          employeeNumber: "EMP-042",
          biometricId: "183TBP",
        },
      ]);
      (prisma.biometricUserMapping.upsert as any).mockResolvedValue({ id: "map-1" });
      (prisma.biometricPunch.updateMany as any).mockResolvedValue({ count: 1 });

      const count = await autoMatchUnmappedUsers("org-1");
      expect(count).toBe(1);
      expect(prisma.biometricUserMapping.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          create: expect.objectContaining({ membershipId: "mem-biometric" }),
        }),
      );
    });

    it("skips auto-match when multiple biometricId matches are ambiguous", async () => {
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceUserId: "183TBP" }]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-a", employeeNumber: "A", biometricId: "183TBP" },
        { id: "mem-b", employeeNumber: "B", biometricId: "183TBP" },
      ]);

      const count = await autoMatchUnmappedUsers("org-1");
      expect(count).toBe(0);
      expect(prisma.biometricUserMapping.upsert).not.toHaveBeenCalled();
    });

    it("skips auto-match when multiple employeeNumber matches are ambiguous", async () => {
      expect(
        resolveAutoMatchMembership("101", [
          { id: "mem-a", employeeNumber: "101", biometricId: null },
          { id: "mem-b", employeeNumber: "101", biometricId: null },
        ]),
      ).toBeNull();
    });
  });

  describe("processPendingPunches Protection Rules", () => {
    it("stamps membershipId before day-wide punch read so checkout punches are included", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({ pairingMode: "toggle" });
      (prisma.biometricPunch.findMany as any)
        // autoMatchUnmappedUsers unmatched scan
        .mockResolvedValueOnce([])
        // processPending pending queue
        .mockResolvedValueOnce([
          {
            id: "punch-out",
            deviceUserId: "183TBP",
            punchedAt: new Date("2026-11-20T05:52:08Z"),
            inOutMode: 1,
            membershipId: null,
            device: { timezone: "Asia/Kolkata" },
          },
        ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "183TBP", membershipId: "mem-183" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-183", employeeNumber: "183TBP", biometricId: null },
      ]);

      const stamp = vi.fn().mockResolvedValue({ count: 1 });
      const dayRead = vi.fn();
      const updateRecord = vi.fn().mockResolvedValue({});
      const createMany = vi.fn().mockResolvedValue({ count: 1 });
      const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
      const markProcessed = vi.fn().mockResolvedValue({ count: 1 });

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  checkIn: new Date("2026-11-20T04:29:37Z"),
                  checkOut: null,
                  source: "biometric",
                },
              ],
              regularizations: [],
            }),
            update: updateRecord,
          },
          attendanceSegment: {
            deleteMany,
            createMany,
          },
          biometricPunch: {
            updateMany: vi.fn(async (args: any) => {
              if (args?.data?.membershipId && !args?.data?.status) {
                stamp(args);
                return { count: 1 };
              }
              return markProcessed(args);
            }),
            findMany: dayRead.mockImplementation(async () => [
              {
                id: "punch-in",
                punchedAt: new Date("2026-11-20T04:29:37Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
              {
                id: "punch-out",
                punchedAt: new Date("2026-11-20T05:52:08Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
            ]),
          },
          leaveRequest: { findFirst: vi.fn().mockResolvedValue(null) },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.processed).toBe(1);
      expect(stamp).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ["punch-out"] } },
          data: { membershipId: "mem-183" },
        }),
      );
      expect(dayRead).toHaveBeenCalled();
      expect(createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              checkIn: new Date("2026-11-20T04:29:37Z"),
              checkOut: new Date("2026-11-20T05:52:08Z"),
              source: "biometric",
            }),
          ],
        }),
      );
      expect(updateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            checkIn: new Date("2026-11-20T04:29:37Z"),
            checkOut: new Date("2026-11-20T05:52:08Z"),
          }),
        }),
      );
    });

    it("does not mark punches processed when the day read misses the batch", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({ pairingMode: "toggle" });
      (prisma.biometricPunch.findMany as any).mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          id: "punch-miss",
          deviceUserId: "183TBP",
          punchedAt: new Date("2026-11-23T04:36:12Z"),
          inOutMode: 1,
          membershipId: null,
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "183TBP", membershipId: "mem-183" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-183", employeeNumber: "183TBP", biometricId: null },
      ]);

      const markProcessed = vi.fn().mockResolvedValue({ count: 1 });
      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({ id: "rec-1", segments: [], regularizations: [] }),
            update: vi.fn(),
          },
          attendanceSegment: {
            deleteMany: vi.fn(),
            createMany: vi.fn(),
          },
          biometricPunch: {
            updateMany: vi.fn(async (args: any) => {
              if (args?.data?.status === "processed") return markProcessed(args);
              return { count: 1 };
            }),
            // Day read returns nothing — the failure mode that wiped today's check-ins
            findMany: vi.fn().mockResolvedValue([]),
          },
          leaveRequest: { findFirst: vi.fn().mockResolvedValue(null) },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.processed).toBe(0);
      expect(markProcessed).not.toHaveBeenCalled();
    });

    it("re-opens check-in when a third toggle punch arrives after a closed session", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({ pairingMode: "toggle" });
      (prisma.biometricPunch.findMany as any).mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          id: "punch-3",
          deviceUserId: "183TBP",
          punchedAt: new Date("2026-11-20T05:58:49Z"),
          inOutMode: 1,
          membershipId: null,
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "183TBP", membershipId: "mem-183" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-183", employeeNumber: "183TBP", biometricId: null },
      ]);

      const createMany = vi.fn().mockResolvedValue({ count: 2 });
      const updateRecord = vi.fn().mockResolvedValue({});

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  checkIn: new Date("2026-11-20T04:29:37Z"),
                  checkOut: new Date("2026-11-20T05:52:08Z"),
                  source: "biometric",
                },
              ],
              regularizations: [],
            }),
            update: updateRecord,
          },
          attendanceSegment: {
            deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
            createMany,
          },
          biometricPunch: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findMany: vi.fn().mockResolvedValue([
              {
                id: "punch-1",
                punchedAt: new Date("2026-11-20T04:29:37Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
              {
                id: "punch-2",
                punchedAt: new Date("2026-11-20T05:52:08Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
              {
                id: "punch-3",
                punchedAt: new Date("2026-11-20T05:58:49Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
            ]),
          },
          leaveRequest: { findFirst: vi.fn().mockResolvedValue(null) },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.processed).toBe(1);
      expect(createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              checkIn: new Date("2026-11-20T04:29:37Z"),
              checkOut: new Date("2026-11-20T05:52:08Z"),
            }),
            expect.objectContaining({
              checkIn: new Date("2026-11-20T05:58:49Z"),
              checkOut: null,
            }),
          ],
        }),
      );
      expect(updateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            checkIn: new Date("2026-11-20T04:29:37Z"),
            checkOut: null,
          }),
        }),
      );
    });

    it("keeps a toggle re-check-in ~1 minute after checkout (outside the 15s bounce floor)", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({
        pairingMode: "toggle",
        duplicateWindowMinutes: 2,
      });
      (prisma.biometricPunch.findMany as any).mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          id: "punch-re-in",
          deviceUserId: "183TBP",
          punchedAt: new Date("2026-11-23T07:17:35Z"),
          inOutMode: 1,
          membershipId: null,
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "183TBP", membershipId: "mem-183" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-183", employeeNumber: "183TBP", biometricId: null },
      ]);

      const createMany = vi.fn().mockResolvedValue({ count: 2 });
      const updateRecord = vi.fn().mockResolvedValue({});

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  checkIn: new Date("2026-11-23T04:36:12Z"),
                  checkOut: new Date("2026-11-23T07:16:34Z"),
                  source: "biometric",
                },
              ],
              regularizations: [],
            }),
            update: updateRecord,
          },
          attendanceSegment: {
            deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
            createMany,
          },
          biometricPunch: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findMany: vi.fn().mockResolvedValue([
              {
                id: "punch-in",
                punchedAt: new Date("2026-11-23T04:36:12Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
              {
                id: "punch-out",
                punchedAt: new Date("2026-11-23T07:16:34Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
              {
                id: "punch-re-in",
                punchedAt: new Date("2026-11-23T07:17:35Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
            ]),
          },
          leaveRequest: { findFirst: vi.fn().mockResolvedValue(null) },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.processed).toBe(1);
      expect(createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              checkIn: new Date("2026-11-23T04:36:12Z"),
              checkOut: new Date("2026-11-23T07:16:34Z"),
            }),
            expect.objectContaining({
              checkIn: new Date("2026-11-23T07:17:35Z"),
              checkOut: null,
            }),
          ],
        }),
      );
      expect(updateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            checkIn: new Date("2026-11-23T04:36:12Z"),
            checkOut: null,
          }),
        }),
      );
    });

    it("drops a toggle double-tap within 15s so it does not close the session", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({
        pairingMode: "toggle",
        duplicateWindowMinutes: 2,
      });
      (prisma.biometricPunch.findMany as any).mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          id: "punch-bounce",
          deviceUserId: "183TBP",
          punchedAt: new Date("2026-11-23T04:36:14Z"),
          inOutMode: 1,
          membershipId: null,
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "183TBP", membershipId: "mem-183" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-183", employeeNumber: "183TBP", biometricId: null },
      ]);

      const createMany = vi.fn().mockResolvedValue({ count: 1 });
      const updateRecord = vi.fn().mockResolvedValue({});

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  checkIn: new Date("2026-11-23T04:36:12Z"),
                  checkOut: null,
                  source: "biometric",
                },
              ],
              regularizations: [],
            }),
            update: updateRecord,
          },
          attendanceSegment: {
            deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
            createMany,
          },
          biometricPunch: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findMany: vi.fn().mockResolvedValue([
              {
                id: "punch-in",
                punchedAt: new Date("2026-11-23T04:36:12Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
              {
                id: "punch-bounce",
                punchedAt: new Date("2026-11-23T04:36:14Z"),
                inOutMode: 1,
                membershipId: "mem-183",
              },
            ]),
          },
          leaveRequest: { findFirst: vi.fn().mockResolvedValue(null) },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.processed).toBe(1);
      expect(createMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: [
            expect.objectContaining({
              checkIn: new Date("2026-11-23T04:36:12Z"),
              checkOut: null,
            }),
          ],
        }),
      );
      expect(updateRecord).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            checkIn: new Date("2026-11-23T04:36:12Z"),
            checkOut: null,
          }),
        }),
      );
    });

    it("freezes payroll-locked records and marks punches locked", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue(null);
      (prisma.biometricPunch.findMany as any).mockResolvedValue([
        {
          id: "punch-1",
          deviceUserId: "101",
          punchedAt: new Date("2026-11-02T09:00:00Z"),
          inOutMode: 0,
          membershipId: "mem-101",
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "101", membershipId: "mem-101" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-101", employeeNumber: "101", biometricId: null },
      ]);

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-locked",
              locked: true,
              segments: [],
            }),
          },
          biometricPunch: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
          leaveRequest: {
            findFirst: vi.fn().mockResolvedValue(null),
          },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.locked).toBe(1);
    });

    it("ignores biometric punches on approved leave days without mutating attendance", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue(null);
      (prisma.biometricPunch.findMany as any).mockResolvedValue([
        {
          id: "punch-2",
          deviceUserId: "101",
          punchedAt: new Date("2026-11-02T09:00:00Z"),
          inOutMode: 0,
          membershipId: "mem-101",
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "101", membershipId: "mem-101" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-101", employeeNumber: "101", biometricId: null },
      ]);

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-leave",
              leaveRequestId: "leave-1",
              segments: [],
            }),
          },
          biometricPunch: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
          leaveRequest: {
            findFirst: vi.fn().mockResolvedValue({ id: "leave-1" }),
          },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.ignored).toBe(1);
    });

    it("ignores biometric punches when day has an approved regularization", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue(null);
      (prisma.biometricPunch.findMany as any).mockResolvedValue([
        {
          id: "punch-3",
          deviceUserId: "101",
          punchedAt: new Date("2026-11-02T09:00:00Z"),
          inOutMode: 0,
          membershipId: "mem-101",
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "101", membershipId: "mem-101" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-101", employeeNumber: "101", biometricId: null },
      ]);

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-reg",
              regularizations: [{ id: "reg-1", status: "approved" }],
              segments: [],
            }),
          },
          biometricPunch: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
          leaveRequest: {
            findFirst: vi.fn().mockResolvedValue(null),
          },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.ignored).toBe(1);
    });

    it("marks punches locked and does not create attendance when payroll period is locked (409)", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue(null);
      (prisma.biometricPunch.findMany as any).mockResolvedValue([
        {
          id: "punch-locked",
          deviceUserId: "101",
          punchedAt: new Date("2026-11-02T09:00:00Z"),
          inOutMode: 0,
          membershipId: "mem-101",
          device: { timezone: "Asia/Kolkata" },
        },
      ]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "101", membershipId: "mem-101" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-101", employeeNumber: "101", biometricId: null },
      ]);

      (assertPayrollUnlockedForDates as any).mockRejectedValueOnce(
        new HttpError(409, "Payroll period is locked"),
      );

      let recordCreated = false;
      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockImplementation(() => {
              recordCreated = true;
              return { id: "rec-should-not-exist" };
            }),
          },
          biometricPunch: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.locked).toBe(1);
      expect(recordCreated).toBe(false);
    });

    it("queries day punches using timezone bounds for punches before 05:30 IST and after 18:30 IST", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue(null);
      // Punch at 02:00 IST (20:30 UTC previous calendar date) and 23:30 IST (18:00 UTC)
      const punchEarly = {
        id: "punch-early",
        deviceUserId: "101",
        punchedAt: new Date("2026-11-01T20:30:00.000Z"),
        inOutMode: 0,
        membershipId: "mem-101",
        device: { timezone: "Asia/Kolkata" },
      };
      const punchLate = {
        id: "punch-late",
        deviceUserId: "101",
        punchedAt: new Date("2026-11-02T18:00:00.000Z"),
        inOutMode: 1,
        membershipId: "mem-101",
        device: { timezone: "Asia/Kolkata" },
      };

      (prisma.biometricPunch.findMany as any).mockResolvedValue([punchEarly, punchLate]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([
        { deviceUserId: "101", membershipId: "mem-101" },
      ]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-101", employeeNumber: "101", biometricId: null },
      ]);

      let capturedWhere: any = null;
      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockResolvedValue({ id: "rec-1", segments: [] }),
            update: vi.fn().mockResolvedValue({ id: "rec-1" }),
          },
          biometricPunch: {
            findMany: vi.fn().mockImplementation((args: any) => {
              capturedWhere = args.where;
              return [punchEarly, punchLate];
            }),
            updateMany: vi.fn().mockResolvedValue({ count: 2 }),
          },
          attendanceSegment: {
            findMany: vi.fn().mockResolvedValue([]),
            deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
            createMany: vi.fn().mockResolvedValue({ count: 1 }),
          },
          leaveRequest: {
            findFirst: vi.fn().mockResolvedValue(null),
          },
        };
        return cb(tx);
      });

      const res = await processPendingPunches("org-1");
      expect(res.processed).toBe(2);
      expect(capturedWhere).toBeDefined();
      expect(capturedWhere.punchedAt.gte).toEqual(
        startOfDayInTimeZone("2026-11-02", "Asia/Kolkata"),
      );
      expect(capturedWhere.punchedAt.lte).toEqual(endOfDayInTimeZone("2026-11-02", "Asia/Kolkata"));
    });
  });

  describe("mapUnmatchedUser cross-tenant isolation", () => {
    it("rejects membership IDs belonging to another organization", async () => {
      (prisma.membership.findFirst as any).mockResolvedValue(null);

      await expect(mapUnmatchedUser("org-1", "183TBP", "mem-from-other-org")).rejects.toThrow(
        "Employee not found in this organization.",
      );

      expect(prisma.biometricUserMapping.upsert).not.toHaveBeenCalled();
    });

    it("attaches valid organization membership and reprocesses punches", async () => {
      (prisma.membership.findFirst as any)
        .mockResolvedValueOnce({ id: "mem-1" })
        .mockResolvedValueOnce({
          profile: { preferredName: null },
          user: { firstName: "Ada", lastName: "Lovelace" },
        });
      (prisma.biometricSettings.findUnique as any).mockResolvedValue(null);
      (prisma.biometricPunch.findMany as any).mockResolvedValue([]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([]);
      (prisma.membership.findMany as any).mockResolvedValue([]);
      (prisma.biometricDeviceCommand.updateMany as any).mockResolvedValue({ count: 0 });
      (prisma.biometricDeviceCommand.create as any).mockResolvedValue({ id: "cmd-1" });

      const result = await mapUnmatchedUser("org-1", "183TBP", "mem-1");
      expect(prisma.biometricUserMapping.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            organizationId_deviceUserId: {
              organizationId: "org-1",
              deviceUserId: "183TBP",
            },
          },
          create: expect.objectContaining({
            organizationId: "org-1",
            deviceUserId: "183TBP",
            membershipId: "mem-1",
          }),
        }),
      );
      expect(prisma.biometricPunch.updateMany).toHaveBeenCalledWith({
        where: {
          organizationId: "org-1",
          deviceUserId: "183TBP",
          status: "unmatched",
        },
        data: {
          membershipId: "mem-1",
          status: "pending",
        },
      });
      expect(result).toHaveProperty("processed");
      expect(result.nameSync.queued).toBe(0);
    });
  });

  describe("queueDeviceUserNameSync", () => {
    it("queues DATA UPDATE USERINFO on devices that saw the PIN", async () => {
      (prisma.membership.findFirst as any).mockResolvedValue({
        profile: { preferredName: "Anantha" },
        user: { firstName: "Nalla", lastName: "Anantha" },
      });
      (prisma.biometricPunch.findMany as any).mockResolvedValue([{ deviceId: "dev-1" }]);
      (prisma.biometricDeviceCommand.updateMany as any).mockResolvedValue({ count: 0 });
      (prisma.biometricDeviceCommand.create as any).mockResolvedValue({ id: "cmd-1" });

      const result = await queueDeviceUserNameSync("org-1", "245FSP", "mem-1");
      expect(result.queued).toBe(1);
      expect(prisma.biometricDeviceCommand.create).toHaveBeenCalledWith({
        data: {
          organizationId: "org-1",
          deviceId: "dev-1",
          command: "DATA UPDATE USERINFO PIN=245FSP\tName=Anantha\tPri=0",
          status: "pending",
        },
      });
    });
  });

  describe("takePendingDeviceCommands", () => {
    beforeEach(() => {
      (prisma.biometricDevice.findMany as any).mockResolvedValue([
        { id: "dev-1", organizationId: "org-1", status: "online" },
      ]);
      (prisma.$transaction as any).mockImplementation((callback: (tx: any) => Promise<any>) =>
        callback({
          $queryRaw: vi.fn().mockResolvedValue([]),
          biometricDeviceCommand: prisma.biometricDeviceCommand,
        }),
      );
    });

    it("returns OK when there is nothing pending", async () => {
      (prisma.biometricDeviceCommand.findMany as any).mockResolvedValue([]);
      await expect(takePendingDeviceCommands("SN-1")).resolves.toBe("OK\n");
    });

    it("marks pending commands sent and returns wire format", async () => {
      (prisma.biometricDeviceCommand.findMany as any).mockResolvedValue([
        {
          id: "cmd-1",
          cmdSeq: 7,
          command: "DATA UPDATE USERINFO PIN=245FSP\tName=Anantha\tPri=0",
        },
      ]);
      (prisma.biometricDeviceCommand.updateMany as any).mockResolvedValue({ count: 1 });

      const body = await takePendingDeviceCommands("SN-1");
      expect(body).toBe("C:7:DATA UPDATE USERINFO PIN=245FSP\tName=Anantha\tPri=0\n");
      expect(prisma.biometricDeviceCommand.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            OR: [{ status: "pending" }, { status: "sent", sentAt: { lt: expect.any(Date) } }],
          }),
        }),
      );
      expect(prisma.biometricDeviceCommand.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ status: { in: ["pending", "sent"] } }),
          data: expect.objectContaining({ status: "sent" }),
        }),
      );
    });

    it("re-delivers unacked sent commands so dropped polls are retried", async () => {
      (prisma.biometricDeviceCommand.findMany as any).mockResolvedValue([
        {
          id: "cmd-2",
          cmdSeq: 8,
          command: "DATA UPDATE USERINFO PIN=245FSP\tName=Ada\tPri=0",
        },
      ]);
      (prisma.biometricDeviceCommand.updateMany as any).mockResolvedValue({ count: 1 });

      const body = await takePendingDeviceCommands("SN-1");
      expect(body).toBe("C:8:DATA UPDATE USERINFO PIN=245FSP\tName=Ada\tPri=0\n");
    });

    it("polls pending commands for every organization using the serial", async () => {
      (prisma.biometricDevice.findMany as any).mockResolvedValue([
        { id: "dev-1", organizationId: "org-1" },
        { id: "dev-2", organizationId: "org-2" },
      ]);
      (prisma.biometricDeviceCommand.findMany as any).mockResolvedValue([]);
      await takePendingDeviceCommands("SN-1");
      expect(prisma.biometricDeviceCommand.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ deviceId: { in: ["dev-1", "dev-2"] } }),
        }),
      );
    });
  });
});
