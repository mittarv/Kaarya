import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/prisma.js", () => ({
  prisma: {
    organization: { findFirst: vi.fn().mockResolvedValue({ timezone: "Asia/Kolkata" }) },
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
    shiftType: {
      findFirst: vi.fn().mockResolvedValue(null),
    },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => {
      const tx = {
        $queryRaw: vi.fn(),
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

vi.mock("../attendance-day-engine.js", async () => ({
  ...(await vi.importActual<typeof import("../attendance-day-engine.js")>(
    "../attendance-day-engine.js",
  )),
  recomputeAttendanceRange: vi.fn().mockResolvedValue(undefined),
}));

import { prisma } from "../../../lib/prisma.js";
import { assertPayrollUnlockedForDates } from "../../../lib/payroll-lock.js";
import { recomputeAttendanceRange } from "../attendance-day-engine.js";
import { HttpError } from "../../../lib/http.js";
import { startOfDayInTimeZone, endOfDayInTimeZone } from "../../../lib/date-only.js";
import {
  autoMatchUnmappedUsers,
  getDeviceBySerialNumber,
  mapUnmatchedUser,
  applyBiometricPunches,
  processPendingPunches,
  queueDeviceUserNameSync,
  recordDeviceHeartbeat,
  recordRawPunches,
  resolveAutoMatchMembership,
  takePendingDeviceCommands,
} from "./biometric.service.js";

describe("biometric.service", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("applyBiometricPunches", () => {
    const at = (clock: string, seconds = 0) =>
      new Date(Date.parse("2026-11-02T" + clock + ":00Z") + seconds * 1000);
    const scan = (id: string, clock: string, inOutMode: number, seconds = 0) => ({
      id,
      punchedAt: at(clock, seconds),
      inOutMode,
    });

    it("ignores repeated arrivals and allows immediate re-entry after a toggle checkout", () => {
      const result = applyBiometricPunches(
        [
          scan("arrival", "09:00", 1),
          scan("repeat", "09:00", 1, 2),
          scan("departure", "18:00", 1),
          scan("return", "18:00", 1, 1),
          scan("repeat-return", "18:00", 1, 15),
          scan("final-departure", "18:00", 1, 16),
        ],
        [],
        "toggle",
      );

      expect(result.ignored).toEqual(
        new Map([
          ["repeat", "Duplicate device punch."],
          ["repeat-return", "Duplicate device punch."],
        ]),
      );
      expect(result.segments).toEqual([
        { checkIn: at("09:00"), checkOut: at("18:00"), source: "biometric" },
        { checkIn: at("18:00", 1), checkOut: at("18:00", 16), source: "biometric" },
      ]);
    });

    it.each(["device", "toggle"] as const)(
      "pairs same-method check-in and checkout in %s mode",
      (mode) => {
        const result = applyBiometricPunches(
          [scan("in", "03:30", 0), scan("out", "14:30", 1)],
          [],
          mode,
        );
        expect(result.added).toEqual([
          { checkIn: at("03:30"), checkOut: at("14:30"), source: "biometric" },
        ]);
        expect(result.ignored.size).toBe(0);
      },
    );

    it.each(["device", "toggle"] as const)(
      "rejects a device checkout while a Kaarya segment is open in %s mode",
      (mode) => {
        const logged = { id: "web", checkIn: at("03:30"), checkOut: null, source: "web" };
        const result = applyBiometricPunches([scan("out", "14:30", 1)], [logged], mode);
        expect(result.segments).toEqual([logged]);
        expect(result.closed).toEqual([]);
        expect(result.ignored.get("out")).toBe("This check-in must be closed in Kaarya.");
      },
    );

    it("preserves a historic mixed segment and can record a biometric segment after a closed Kaarya segment", () => {
      const fixed = [
        { id: "historic", checkIn: at("02:00"), checkOut: at("03:00"), source: "mixed" },
        { id: "web", checkIn: at("03:30"), checkOut: at("06:30"), source: "web" },
      ];
      const result = applyBiometricPunches(
        [scan("in", "07:00", 0), scan("out", "14:30", 1)],
        fixed,
        "device",
      );
      expect(result.segments).toEqual([
        ...fixed,
        { checkIn: at("07:00"), checkOut: at("14:30"), source: "biometric" },
      ]);
    });

    it("leaves the session open on repeated check-in and skips a delayed punch that overlaps existing attendance", () => {
      const prior = { id: "bio", checkIn: at("05:00"), checkOut: null, source: "biometric" };
      const result = applyBiometricPunches(
        [scan("late", "04:00", 1), scan("repeat", "06:00", 0)],
        [prior],
        "device",
      );
      expect(result.segments).toEqual([prior]);
      expect(result.ignored.size).toBe(2);
    });

    it("logs an explicit orphan checkout without opening a new session", () => {
      const result = applyBiometricPunches([scan("out", "14:30", 1)], [], "device");
      expect(result.segments).toEqual([]);
      expect(result.ignored.get("out")).toBe("No open biometric check-in.");
    });

    it("handles device modes for break and overtime sessions", () => {
      const result = applyBiometricPunches(
        [
          scan("in", "03:30", 0),
          scan("break", "06:30", 2),
          scan("back", "07:00", 3),
          scan("out", "12:30", 1),
          scan("ot", "12:45", 4),
          scan("end", "14:30", 5),
        ],
        [],
        "device",
      );
      expect(result.added.map(({ checkOut }) => checkOut)).toEqual([
        at("06:30"),
        at("12:30"),
        at("14:30"),
      ]);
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
    it("logs a wrong-method punch at 8 PM and preserves a Kaarya check-in", async () => {
      const punch = {
        id: "wrong-method",
        deviceUserId: "101",
        membershipId: "mem-101",
        status: "pending",
        punchedAt: new Date("2026-11-20T14:30:00Z"),
        inOutMode: 1,
      };
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({
        pairingMode: "device",
        autoMatchOnEmployeeNumber: false,
      });
      (prisma.biometricPunch.findMany as any).mockResolvedValueOnce([punch]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([]);
      (prisma.membership.findMany as any).mockResolvedValue([]);
      const tx = {
        $queryRaw: vi.fn(),
        attendanceRecord: {
          findUnique: vi.fn().mockResolvedValue({
            id: "rec-1",
            organizationId: "org-1",
            locked: false,
            segments: [
              {
                id: "web",
                checkIn: new Date("2026-11-20T03:30:00Z"),
                checkOut: null,
                source: "web",
              },
            ],
          }),
          update: vi.fn(),
        },
        biometricPunch: {
          findMany: vi.fn().mockResolvedValue([punch]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        leaveRequest: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      (prisma.$transaction as any).mockImplementationOnce((cb: any) => cb(tx));
      await expect(processPendingPunches("org-1")).resolves.toEqual({
        processed: 0,
        ignored: 1,
        locked: 0,
        unmatched: 0,
      });
      expect(tx.biometricPunch.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "ignored",
            failureReason: "This check-in must be closed in Kaarya.",
          }),
        }),
      );
      expect(tx.attendanceRecord.update).not.toHaveBeenCalled();
    });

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
      const updateMany = vi.fn().mockResolvedValue({ count: 1 });
      const markProcessed = vi.fn().mockResolvedValue({ count: 1 });

      (prisma.$transaction as any).mockImplementationOnce(async (cb: any) => {
        const tx = {
          $queryRaw: vi.fn(),
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              organizationId: "org-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  id: "seg-1",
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
            updateMany,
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
          where: expect.objectContaining({ id: { in: ["punch-out"] } }),
          data: { membershipId: "mem-183" },
        }),
      );
      expect(dayRead).toHaveBeenCalled();
      expect(createMany).not.toHaveBeenCalled();
      expect(updateMany).toHaveBeenCalledWith({
        where: {
          id: "seg-1",
          organizationId: "org-1",
          attendanceRecordId: "rec-1",
          checkOut: null,
        },
        data: { checkOut: new Date("2026-11-20T05:52:08Z") },
      });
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
          $queryRaw: vi.fn(),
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
          $queryRaw: vi.fn(),
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              organizationId: "org-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  id: "seg-1",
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

    it("opens a new toggle interval one second after checkout", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({
        pairingMode: "toggle",
        duplicateWindowMinutes: 2,
      });
      (prisma.biometricPunch.findMany as any).mockResolvedValueOnce([]).mockResolvedValueOnce([
        {
          id: "punch-re-in",
          deviceUserId: "183TBP",
          punchedAt: new Date("2026-11-23T07:16:35Z"),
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
          $queryRaw: vi.fn(),
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              organizationId: "org-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  id: "seg-1",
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
                punchedAt: new Date("2026-11-23T07:16:35Z"),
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
              checkIn: new Date("2026-11-23T07:16:35Z"),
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

    it("suppresses repeated same-direction device punches within the configured window", async () => {
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({
        pairingMode: "device",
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
          $queryRaw: vi.fn(),
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-1",
              organizationId: "org-1",
              locked: false,
              leaveRequestId: null,
              segments: [
                {
                  id: "seg-1",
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
      expect(res.processed).toBe(0);
      expect(res.ignored).toBe(1);
      expect(createMany).not.toHaveBeenCalled();
      expect(updateRecord).not.toHaveBeenCalled();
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
          $queryRaw: vi.fn(),
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-locked",
              organizationId: "org-1",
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
          $queryRaw: vi.fn(),
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-leave",
              organizationId: "org-1",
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
          $queryRaw: vi.fn(),
          attendanceRecord: {
            findUnique: vi.fn().mockResolvedValue({
              id: "rec-reg",
              organizationId: "org-1",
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
          $queryRaw: vi.fn(),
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
          $queryRaw: vi.fn(),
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

  describe("processPendingPunches overnight shifts", () => {
    const nightShift = { id: "night", name: "Night", startTime: "21:00", endTime: "06:00" };

    /** One pending punch for mem-7 and a transaction whose day already holds `segments`. */
    const runOne = async (args: {
      punchedAt: Date;
      memberShift: typeof nightShift | null;
      defaultShift?: typeof nightShift | null;
      segments: Array<{ id: string; checkIn: Date; checkOut: Date | null; source: string }>;
      dayPunches: Array<{ id: string; punchedAt: Date; status: string }>;
    }) => {
      const pending = {
        id: "p-new",
        deviceUserId: "7",
        membershipId: "mem-7",
        status: "pending",
        punchedAt: args.punchedAt,
        inOutMode: 1,
      };
      (prisma.biometricSettings.findUnique as any).mockResolvedValue({
        pairingMode: "toggle",
        autoMatchOnEmployeeNumber: false,
      });
      (prisma.biometricPunch.findMany as any).mockResolvedValueOnce([pending]);
      (prisma.biometricUserMapping.findMany as any).mockResolvedValue([]);
      (prisma.membership.findMany as any).mockResolvedValue([
        { id: "mem-7", employeeNumber: "7", biometricId: null, shiftType: args.memberShift },
      ]);
      (prisma.shiftType.findFirst as any).mockResolvedValue(args.defaultShift ?? null);
      const tx = {
        $queryRaw: vi.fn(),
        attendanceRecord: {
          findUnique: vi.fn().mockResolvedValue({
            id: "rec-7",
            organizationId: "org-1",
            locked: false,
            leaveRequestId: null,
            checkIn: args.segments[0]?.checkIn ?? null,
            segments: args.segments,
            regularizations: [],
          }),
          create: vi.fn().mockImplementation(({ data }: any) => ({ id: "rec-new", ...data })),
          update: vi.fn().mockResolvedValue({}),
        },
        attendanceSegment: {
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        biometricPunch: {
          findMany: vi.fn().mockResolvedValue([
            ...args.dayPunches.map((punch) => ({
              ...punch,
              inOutMode: 1,
              membershipId: "mem-7",
            })),
            { ...pending },
          ]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        leaveRequest: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      (prisma.$transaction as any).mockImplementationOnce((cb: any) => cb(tx));
      const result = await processPendingPunches("org-1");
      return { tx, result };
    };

    it("closes last night's check-in with an after-midnight punch instead of opening a new day", async () => {
      const checkIn = new Date("2026-11-20T15:32:00Z"); // 21:02 IST on 2026-11-20
      const { tx } = await runOne({
        punchedAt: new Date("2026-11-21T00:35:00Z"), // 06:05 IST on 2026-11-21
        memberShift: nightShift,
        segments: [{ id: "seg-night", checkIn, checkOut: null, source: "biometric" }],
        dayPunches: [{ id: "p-in", punchedAt: checkIn, status: "processed" }],
      });

      expect(tx.attendanceRecord.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            membershipId_workDate: {
              membershipId: "mem-7",
              workDate: new Date("2026-11-20T00:00:00.000Z"),
            },
          },
        }),
      );
      expect(tx.attendanceSegment.updateMany).toHaveBeenCalledWith({
        where: {
          id: "seg-night",
          organizationId: "org-1",
          attendanceRecordId: "rec-7",
          checkOut: null,
        },
        data: { checkOut: new Date("2026-11-21T00:35:00Z") },
      });
      expect(tx.attendanceSegment.createMany).not.toHaveBeenCalled();
      expect(recomputeAttendanceRange).toHaveBeenCalledWith(expect.anything(), {
        organizationId: "org-1",
        membershipId: "mem-7",
        startDate: "2026-11-20",
        endDate: "2026-11-20",
      });
    });

    it("reads the night's punches across both calendar days and leaves out the night before's", async () => {
      const checkIn = new Date("2026-11-20T15:32:00Z"); // 21:02 IST on 2026-11-20
      const { tx } = await runOne({
        punchedAt: new Date("2026-11-21T00:35:00Z"), // 06:05 IST on 2026-11-21
        memberShift: nightShift,
        segments: [{ id: "seg-night", checkIn, checkOut: null, source: "biometric" }],
        dayPunches: [
          // 06:10 IST on 2026-11-20 closed the night of 2026-11-19, so it is not this night's.
          { id: "p-prev-night", punchedAt: new Date("2026-11-20T00:40:00Z"), status: "processed" },
          { id: "p-in", punchedAt: checkIn, status: "processed" },
        ],
      });

      expect(tx.biometricPunch.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            punchedAt: {
              gte: new Date("2026-11-19T18:30:00.000Z"), // 00:00 IST on 2026-11-20
              lte: new Date("2026-11-21T18:29:59.999Z"), // 23:59:59.999 IST on 2026-11-21
            },
          }),
        }),
      );
      // Closing still works: the night before's punch did not count toward this night.
      expect(tx.attendanceSegment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({ data: { checkOut: new Date("2026-11-21T00:35:00Z") } }),
      );
    });

    it("uses the organization's default shift when the employee has none", async () => {
      const checkIn = new Date("2026-11-20T15:32:00Z");
      const { tx } = await runOne({
        punchedAt: new Date("2026-11-21T00:35:00Z"),
        memberShift: null,
        defaultShift: nightShift,
        segments: [{ id: "seg-night", checkIn, checkOut: null, source: "biometric" }],
        dayPunches: [{ id: "p-in", punchedAt: checkIn, status: "processed" }],
      });

      expect(
        tx.attendanceRecord.findUnique.mock.calls[0]![0].where.membershipId_workDate.workDate,
      ).toEqual(new Date("2026-11-20T00:00:00.000Z"));
    });

    it("starts a new day for a night-shift punch after shift end + 4 hours", async () => {
      const { tx } = await runOne({
        punchedAt: new Date("2026-11-21T15:30:00Z"), // 21:00 IST on 2026-11-21
        memberShift: nightShift,
        segments: [],
        dayPunches: [],
      });

      expect(
        tx.attendanceRecord.findUnique.mock.calls[0]![0].where.membershipId_workDate.workDate,
      ).toEqual(new Date("2026-11-21T00:00:00.000Z"));
    });

    it("keeps a day shift on the calendar date of the punch", async () => {
      const { tx } = await runOne({
        punchedAt: new Date("2026-11-21T00:35:00Z"), // 06:05 IST on 2026-11-21
        memberShift: { id: "day", name: "Day", startTime: "09:00", endTime: "18:00" },
        segments: [],
        dayPunches: [],
      });

      expect(
        tx.attendanceRecord.findUnique.mock.calls[0]![0].where.membershipId_workDate.workDate,
      ).toEqual(new Date("2026-11-21T00:00:00.000Z"));
      expect(tx.biometricPunch.findMany.mock.calls[0]![0].where.punchedAt).toEqual({
        gte: new Date("2026-11-20T18:30:00.000Z"), // 00:00 IST on 2026-11-21
        lte: new Date("2026-11-21T18:29:59.999Z"),
      });
    });
  });
});
