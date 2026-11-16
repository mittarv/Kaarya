import { Router, type Response, type NextFunction } from "express";
import { z } from "zod";
import { prisma } from "../../../lib/prisma.js";
import {
  requireAuth,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../../middleware/auth.js";
import { requireModuleEnabled } from "../../../middleware/module-enabled.js";
import {
  autoMatchUnmappedUsers,
  mapUnmatchedUser,
  processPendingPunches,
} from "./biometric.service.js";

const biometricRouter = Router();

// Guarded routes: organization member, attendance module enabled, biometric_essl module enabled
biometricRouter.use(
  requireAuth,
  requireOrgMember,
  requireModuleEnabled("attendance"),
  requireModuleEnabled("biometric_essl"),
);

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

/**
 * GET /api/org/attendance/biometric/server-info
 * Returns current server host/domain and port for entering into the eSSL machine.
 */
biometricRouter.get(
  "/server-info",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const rawHost = req.get("x-forwarded-host") || req.get("host") || "localhost:4000";
    const [domainOrIp, rawPort] = rawHost.split(":");
    const protocol = req.get("x-forwarded-proto") || req.protocol || "http";
    const defaultPort = protocol === "https" ? 443 : 80;
    const port = rawPort ? parseInt(rawPort, 10) : defaultPort;

    res.json({
      success: true,
      data: {
        serverAddress: domainOrIp,
        serverPort: port,
        protocol,
        isDomain: !/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(domainOrIp),
        fullUrl: `${protocol}://${rawHost}`,
        admsPath: "/iclock/cdata",
      },
    });
  }),
);

/**
 * GET /api/org/attendance/biometric/devices
 * Lists all registered biometric machines with live online/offline status.
 */
biometricRouter.get(
  "/devices",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;

    const settings = await prisma.biometricSettings.findUnique({
      where: { organizationId },
    });
    const thresholdMinutes = settings?.offlineThresholdMinutes ?? 5;
    const thresholdMs = thresholdMinutes * 60 * 1000;
    const now = Date.now();

    const devices = await prisma.biometricDevice.findMany({
      where: { organizationId },
      include: {
        _count: {
          select: { punches: true, userMappings: true },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const rows = devices.map((d) => {
      const isRecentlySeen = d.lastSeenAt ? now - d.lastSeenAt.getTime() < thresholdMs : false;
      const status = d.status === "disabled" ? "disabled" : isRecentlySeen ? "online" : "offline";
      return {
        id: d.id,
        serialNumber: d.serialNumber,
        name: d.name,
        location: d.location,
        timezone: d.timezone,
        status,
        lastSeenAt: d.lastSeenAt,
        lastPunchAt: d.lastPunchAt,
        ipAddress: d.ipAddress,
        firmwareVersion: d.firmwareVersion,
        pushVersion: d.pushVersion,
        totalPunches: d._count.punches,
        totalMappings: d._count.userMappings,
        createdAt: d.createdAt,
      };
    });

    res.json({ success: true, data: rows });
  }),
);

const registerDeviceSchema = z.object({
  serialNumber: z.string().trim().min(2).max(64),
  name: z.string().trim().min(2).max(191),
  location: z.string().trim().max(191).optional().nullable(),
  timezone: z.string().trim().default("Asia/Kolkata"),
});

/**
 * POST /api/org/attendance/biometric/devices
 * Registers a new biometric machine.
 */
biometricRouter.post(
  "/devices",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const parsed = registerDeviceSchema.parse(req.body);

    const existing = await prisma.biometricDevice.findUnique({
      where: { serialNumber: parsed.serialNumber },
    });

    if (existing) {
      if (existing.organizationId === organizationId) {
        res.status(409).json({
          success: false,
          message: "A device with this serial number is already registered in this organization.",
        });
        return;
      }
      res.status(409).json({
        success: false,
        message: "This serial number is already registered to another organization.",
      });
      return;
    }

    const device = await prisma.biometricDevice.create({
      data: {
        organizationId,
        serialNumber: parsed.serialNumber,
        name: parsed.name,
        location: parsed.location || null,
        timezone: parsed.timezone || "Asia/Kolkata",
        status: "offline",
      },
    });

    res.status(201).json({
      success: true,
      message: "Biometric device registered successfully.",
      data: device,
    });
  }),
);

const updateDeviceSchema = z.object({
  name: z.string().trim().min(2).max(191).optional(),
  location: z.string().trim().max(191).optional().nullable(),
  timezone: z.string().trim().optional(),
  status: z.enum(["online", "offline", "disabled"]).optional(),
});

/**
 * PATCH /api/org/attendance/biometric/devices/:id
 */
biometricRouter.patch(
  "/devices/:id",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const id = String(req.params.id);
    const parsed = updateDeviceSchema.parse(req.body);

    const existing = await prisma.biometricDevice.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Device not found." });
      return;
    }

    const updated = await prisma.biometricDevice.update({
      where: { id },
      data: {
        ...(parsed.name ? { name: parsed.name } : {}),
        ...(parsed.location !== undefined ? { location: parsed.location } : {}),
        ...(parsed.timezone ? { timezone: parsed.timezone } : {}),
        ...(parsed.status ? { status: parsed.status } : {}),
      },
    });

    res.json({ success: true, message: "Device updated.", data: updated });
  }),
);

/**
 * DELETE /api/org/attendance/biometric/devices/:id
 */
biometricRouter.delete(
  "/devices/:id",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const id = String(req.params.id);

    const existing = await prisma.biometricDevice.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Device not found." });
      return;
    }

    await prisma.biometricDevice.delete({ where: { id } });
    res.json({ success: true, message: "Device deleted." });
  }),
);

/**
 * GET /api/org/attendance/biometric/mappings
 * Lists all employee user mappings for the organization.
 */
biometricRouter.get(
  "/mappings",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;

    const mappings = await prisma.biometricUserMapping.findMany({
      where: { organizationId },
      include: {
        membership: {
          select: {
            id: true,
            employeeNumber: true,
            biometricId: true,
            employmentStatus: true,
            department: { select: { name: true } },
            designation: { select: { name: true } },
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                email: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    res.json({
      success: true,
      data: mappings.map((m) => ({
        id: m.id,
        deviceUserId: m.deviceUserId,
        membershipId: m.membershipId,
        employeeName: `${m.membership.user.firstName} ${m.membership.user.lastName}`.trim(),
        employeeNumber: m.membership.employeeNumber,
        biometricId: m.membership.biometricId,
        department: m.membership.department?.name,
        designation: m.membership.designation?.name,
        avatarUrl: m.membership.user.avatarUrl,
        employmentStatus: m.membership.employmentStatus,
        createdAt: m.createdAt,
      })),
    });
  }),
);

const saveMappingSchema = z.object({
  deviceUserId: z.string().trim().min(1).max(64),
  membershipId: z.string().trim().min(1),
});

/**
 * POST /api/org/attendance/biometric/mappings
 * Creates or updates an employee mapping.
 */
biometricRouter.post(
  "/mappings",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const parsed = saveMappingSchema.parse(req.body);

    const membership = await prisma.membership.findFirst({
      where: { id: parsed.membershipId, organizationId },
    });
    if (!membership) {
      res.status(404).json({ success: false, message: "Employee not found." });
      return;
    }

    const mapping = await prisma.biometricUserMapping.upsert({
      where: {
        organizationId_deviceUserId: {
          organizationId,
          deviceUserId: parsed.deviceUserId,
        },
      },
      create: {
        organizationId,
        deviceUserId: parsed.deviceUserId,
        membershipId: parsed.membershipId,
      },
      update: {
        membershipId: parsed.membershipId,
      },
    });

    // Mark historical punches as pending and trigger reprocessing
    await prisma.biometricPunch.updateMany({
      where: {
        organizationId,
        deviceUserId: parsed.deviceUserId,
        status: "unmatched",
      },
      data: {
        membershipId: parsed.membershipId,
        status: "pending",
      },
    });

    void processPendingPunches(organizationId);

    res.status(201).json({
      success: true,
      message: "Mapping saved and past punches queued for processing.",
      data: mapping,
    });
  }),
);

/**
 * DELETE /api/org/attendance/biometric/mappings/:id
 */
biometricRouter.delete(
  "/mappings/:id",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const id = String(req.params.id);

    const existing = await prisma.biometricUserMapping.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Mapping not found." });
      return;
    }

    await prisma.biometricUserMapping.delete({ where: { id } });
    res.json({ success: true, message: "Mapping deleted." });
  }),
);

/**
 * POST /api/org/attendance/biometric/mappings/auto-match
 * Automatically matches unmatched machine IDs to employees by employee number.
 */
biometricRouter.post(
  "/mappings/auto-match",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const matchedCount = await autoMatchUnmappedUsers(organizationId);
    if (matchedCount > 0) {
      void processPendingPunches(organizationId);
    }
    res.json({
      success: true,
      message: `Auto-matched ${matchedCount} employee${matchedCount === 1 ? "" : "s"}.`,
      data: { matchedCount },
    });
  }),
);

/**
 * GET /api/org/attendance/biometric/unmatched
 * Lists distinct unmapped machine IDs with punch counts.
 */
biometricRouter.get(
  "/unmatched",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;

    const unmatchedPunches = await prisma.biometricPunch.findMany({
      where: { organizationId, status: "unmatched" },
      orderBy: { punchedAt: "desc" },
    });

    const map = new Map<
      string,
      {
        deviceUserId: string;
        punchCount: number;
        firstSeen: Date;
        lastSeen: Date;
        lastDeviceLocalTime: string;
      }
    >();

    for (const p of unmatchedPunches) {
      const existing = map.get(p.deviceUserId);
      if (!existing) {
        map.set(p.deviceUserId, {
          deviceUserId: p.deviceUserId,
          punchCount: 1,
          firstSeen: p.punchedAt,
          lastSeen: p.punchedAt,
          lastDeviceLocalTime: p.deviceLocalTime,
        });
      } else {
        existing.punchCount++;
        if (p.punchedAt < existing.firstSeen) existing.firstSeen = p.punchedAt;
        if (p.punchedAt > existing.lastSeen) {
          existing.lastSeen = p.punchedAt;
          existing.lastDeviceLocalTime = p.deviceLocalTime;
        }
      }
    }

    res.json({ success: true, data: Array.from(map.values()) });
  }),
);

/**
 * POST /api/org/attendance/biometric/unmatched/map
 * Maps an unmatched user ID to an employee and reprocesses past punches.
 */
biometricRouter.post(
  "/unmatched/map",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const parsed = saveMappingSchema.parse(req.body);

    const result = await mapUnmatchedUser(organizationId, parsed.deviceUserId, parsed.membershipId);

    res.json({
      success: true,
      message: `Employee mapped. Processed ${result.processed} punches.`,
      data: result,
    });
  }),
);

/**
 * GET /api/org/attendance/biometric/punches
 * Lists raw punches log with filtering and pagination.
 */
biometricRouter.get(
  "/punches",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const status = req.query.status ? String(req.query.status) : undefined;
    const deviceId = req.query.deviceId ? String(req.query.deviceId) : undefined;
    const limit = Math.min(parseInt(String(req.query.limit || "50"), 10) || 50, 100);
    const offset = Math.max(parseInt(String(req.query.offset || "0"), 10) || 0, 0);

    const where = {
      organizationId,
      ...(status ? { status } : {}),
      ...(deviceId ? { deviceId } : {}),
    };

    const [total, rows] = await Promise.all([
      prisma.biometricPunch.count({ where }),
      prisma.biometricPunch.findMany({
        where,
        include: {
          device: { select: { id: true, name: true, serialNumber: true } },
          membership: {
            select: {
              id: true,
              employeeNumber: true,
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
        orderBy: { punchedAt: "desc" },
        take: limit,
        skip: offset,
      }),
    ]);

    res.json({
      success: true,
      data: {
        total,
        limit,
        offset,
        punches: rows.map((p) => ({
          id: p.id,
          deviceUserId: p.deviceUserId,
          deviceName: p.device.name,
          deviceSerialNumber: p.device.serialNumber,
          punchedAt: p.punchedAt,
          deviceLocalTime: p.deviceLocalTime,
          inOutMode: p.inOutMode,
          directionLabel:
            p.inOutMode === 0 ? "Check In" : p.inOutMode === 1 ? "Check Out" : "Break/Other",
          verifyMode: p.verifyMode,
          status: p.status,
          failureReason: p.failureReason,
          employeeName: p.membership
            ? `${p.membership.user.firstName} ${p.membership.user.lastName}`.trim()
            : null,
          employeeNumber: p.membership?.employeeNumber ?? null,
          processedAt: p.processedAt,
        })),
      },
    });
  }),
);

/**
 * POST /api/org/attendance/biometric/reprocess
 * Manually queues and reprocesses all pending punches.
 */
biometricRouter.post(
  "/reprocess",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const result = await processPendingPunches(organizationId);
    res.json({
      success: true,
      message: `Reprocessed punches: ${result.processed} processed, ${result.unmatched} unmatched.`,
      data: result,
    });
  }),
);

/**
 * GET /api/org/attendance/biometric/settings
 */
biometricRouter.get(
  "/settings",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const settings = (await prisma.biometricSettings.findUnique({
      where: { organizationId },
    })) ?? {
      pairingMode: "device",
      duplicateWindowMinutes: 2,
      offlineThresholdMinutes: 5,
      autoMatchOnEmployeeNumber: true,
    };

    res.json({ success: true, data: settings });
  }),
);

const updateSettingsSchema = z.object({
  pairingMode: z.enum(["device", "toggle"]).optional(),
  duplicateWindowMinutes: z.number().int().min(0).max(60).optional(),
  offlineThresholdMinutes: z.number().int().min(1).max(60).optional(),
  autoMatchOnEmployeeNumber: z.boolean().optional(),
});

/**
 * PATCH /api/org/attendance/biometric/settings
 */
biometricRouter.patch(
  "/settings",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const parsed = updateSettingsSchema.parse(req.body);

    const settings = await prisma.biometricSettings.upsert({
      where: { organizationId },
      create: {
        organizationId,
        pairingMode: parsed.pairingMode ?? "device",
        duplicateWindowMinutes: parsed.duplicateWindowMinutes ?? 2,
        offlineThresholdMinutes: parsed.offlineThresholdMinutes ?? 5,
        autoMatchOnEmployeeNumber: parsed.autoMatchOnEmployeeNumber ?? true,
      },
      update: {
        ...(parsed.pairingMode ? { pairingMode: parsed.pairingMode } : {}),
        ...(parsed.duplicateWindowMinutes !== undefined
          ? { duplicateWindowMinutes: parsed.duplicateWindowMinutes }
          : {}),
        ...(parsed.offlineThresholdMinutes !== undefined
          ? { offlineThresholdMinutes: parsed.offlineThresholdMinutes }
          : {}),
        ...(parsed.autoMatchOnEmployeeNumber !== undefined
          ? { autoMatchOnEmployeeNumber: parsed.autoMatchOnEmployeeNumber }
          : {}),
      },
    });

    res.json({ success: true, message: "Biometric settings updated.", data: settings });
  }),
);

export default biometricRouter;
