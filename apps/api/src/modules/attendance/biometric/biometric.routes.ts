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
  queueDeviceUserNameSync,
} from "./biometric.service.js";
import { isValidIanaTimeZone } from "./adms.protocol.js";
import {
  endOfDayInTimeZone,
  startOfDayInTimeZone,
  todayInTimeZone,
} from "../../../lib/date-only.js";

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

export type AdmsEndpointInfo = {
  serverAddress: string;
  serverPort: number;
  protocol: "http" | "https";
  httpsRequired: boolean;
  notes: string;
};

const isIpv4 = (value: string) => /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value);

const parseHostPort = (raw: string): { host: string; port: number | null } => {
  const withoutScheme = raw.replace(/^https?:\/\//i, "").split("/")[0] || "";
  if (!withoutScheme) return { host: "", port: null };

  // host:port — take the last ":" so IPv4 + port works; bracketed IPv6 is unused here.
  const colon = withoutScheme.lastIndexOf(":");
  if (colon > 0 && colon < withoutScheme.length - 1) {
    const maybeHost = withoutScheme.slice(0, colon);
    const maybePort = withoutScheme.slice(colon + 1);
    if (/^\d+$/.test(maybePort) && !maybeHost.includes("]")) {
      return { host: maybeHost, port: parseInt(maybePort, 10) };
    }
  }
  return { host: withoutScheme, port: null };
};

const resolveConfiguredHttps = (configured: string): boolean => {
  const flag = (process.env.BIOMETRIC_ADMS_HTTPS || "").trim().toLowerCase();
  if (flag === "1" || flag === "true" || flag === "on") return true;
  if (flag === "0" || flag === "false" || flag === "off") return false;
  return /^https:/i.test(configured);
};

/**
 * Resolve the hostname machines should dial for ADMS.
 * Prefer BIOMETRIC_ADMS_HOST (set per environment, optional :port). Otherwise,
 * for Cloudflare-fronted mittarv / kaarya app hosts, recommend the DNS-only
 * ADMS subdomain over HTTP :80 so older eSSL firmware (no TLS 1.3) can connect.
 */
export const resolveAdmsEndpoint = (
  requestHost: string,
  requestProtocol: string,
): AdmsEndpointInfo => {
  const configured = (process.env.BIOMETRIC_ADMS_HOST || "").trim();
  if (configured) {
    const { host, port: configuredPort } = parseHostPort(configured);
    const useHttps = resolveConfiguredHttps(configured);
    const serverPort = configuredPort ?? (useHttps ? 443 : 80);
    return {
      serverAddress: host,
      serverPort,
      protocol: useHttps ? "https" : "http",
      httpsRequired: useHttps,
      notes:
        "Use this hostname on the machine Cloud Server / ADMS screen. Leave HTTPS off unless your ADMS host terminates TLS the device can speak.",
    };
  }

  const { host: domainOrIp, port: requestPort } = parseHostPort(requestHost);
  const looksLikeMittarvApp =
    /(^|\.)mittarv\.com$/i.test(domainOrIp) ||
    /^kaarya\./i.test(domainOrIp) ||
    /^karya(-beta)?\./i.test(domainOrIp);

  if (looksLikeMittarvApp && domainOrIp.includes(".") && !isIpv4(domainOrIp)) {
    const admsHost = /^adms\./i.test(domainOrIp)
      ? domainOrIp
      : ["adms", ...domainOrIp.split(".")].join(".");
    return {
      serverAddress: admsHost,
      serverPort: 80,
      protocol: "http",
      httpsRequired: false,
      notes:
        "Machines use a DNS-only ADMS hostname over HTTP (port 80, HTTPS OFF). The main website stays on HTTPS behind Cloudflare. Set BIOMETRIC_ADMS_HOST if this guess is wrong for your environment.",
    };
  }

  const protocol = (requestProtocol || "http").toLowerCase() === "https" ? "https" : "http";
  const defaultPort = protocol === "https" ? 443 : 80;
  const port = requestPort ?? defaultPort;
  return {
    serverAddress: domainOrIp,
    serverPort: Number.isFinite(port) ? port : defaultPort,
    protocol,
    httpsRequired: protocol === "https",
    notes:
      "Enter this server address on the machine. Do not include http:// or https://. For Cloudflare-fronted installs, set BIOMETRIC_ADMS_HOST to a DNS-only ADMS hostname (often HTTP :80) so older machines can connect.",
  };
};

/**
 * GET /api/org/attendance/biometric/server-info
 * Returns the ADMS endpoint values to enter into the eSSL / ZKTeco machine.
 */
biometricRouter.get(
  "/server-info",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const rawHost = req.get("x-forwarded-host") || req.get("host") || "localhost:4000";
    const protocol = req.get("x-forwarded-proto") || req.protocol || "http";
    const endpoint = resolveAdmsEndpoint(rawHost, protocol);

    res.json({
      success: true,
      data: {
        serverAddress: endpoint.serverAddress,
        serverPort: endpoint.serverPort,
        protocol: endpoint.protocol,
        httpsRequired: endpoint.httpsRequired,
        isDomain: !/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(endpoint.serverAddress),
        fullUrl: `${endpoint.protocol}://${endpoint.serverAddress}:${endpoint.serverPort}`,
        admsPath: "/iclock/cdata",
        notes: endpoint.notes,
      },
    });
  }),
);

/**
 * GET /api/org/attendance/biometric/summary
 * Returns operational summary KPIs for the biometric console.
 */
biometricRouter.get(
  "/summary",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;

    const [org, settings, devices] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: { timezone: true },
      }),
      prisma.biometricSettings.findUnique({
        where: { organizationId },
        select: { offlineThresholdMinutes: true },
      }),
      prisma.biometricDevice.findMany({
        where: { organizationId },
        select: { status: true, lastSeenAt: true },
      }),
    ]);

    const timeZone = org?.timezone || "Asia/Kolkata";
    const todayStr = todayInTimeZone(timeZone, new Date());
    const todayStart = startOfDayInTimeZone(todayStr, timeZone);
    const todayEnd = endOfDayInTimeZone(todayStr, timeZone);

    const thresholdMinutes = settings?.offlineThresholdMinutes ?? 5;
    const thresholdMs = thresholdMinutes * 60 * 1000;
    const now = Date.now();

    const devicesTotal = devices.length;
    const devicesOnline = devices.filter(
      (d) => d.status !== "disabled" && d.lastSeenAt && now - d.lastSeenAt.getTime() < thresholdMs,
    ).length;

    const [punchesToday, unmatchedGroups, pendingCount, lastPunch] = await Promise.all([
      prisma.biometricPunch.count({
        where: {
          organizationId,
          punchedAt: { gte: todayStart, lte: todayEnd },
        },
      }),
      prisma.biometricPunch.groupBy({
        by: ["deviceUserId"],
        where: { organizationId, status: "unmatched" },
      }),
      prisma.biometricPunch.count({
        where: { organizationId, status: "pending" },
      }),
      prisma.biometricPunch.findFirst({
        where: { organizationId },
        orderBy: { punchedAt: "desc" },
        select: { punchedAt: true, deviceUserId: true },
      }),
    ]);

    res.json({
      success: true,
      data: {
        devicesOnline,
        devicesTotal,
        punchesToday,
        unmatchedIds: unmatchedGroups.length,
        pendingCount,
        lastPunchAt: lastPunch?.punchedAt ?? null,
        lastPunchDeviceUserId: lastPunch?.deviceUserId ?? null,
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
  timezone: z
    .string()
    .trim()
    .refine(isValidIanaTimeZone, { message: "Invalid IANA time zone." })
    .default("Asia/Kolkata"),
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
  timezone: z
    .string()
    .trim()
    .refine(isValidIanaTimeZone, { message: "Invalid IANA time zone." })
    .optional(),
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

    const deviceUserIds = mappings.map((m) => m.deviceUserId);
    // Uses hrms_ce_biometric_punches_org_user_punch_idx (organizationId, deviceUserId, punchedAt).
    const lastPunches =
      deviceUserIds.length === 0
        ? []
        : await prisma.biometricPunch.groupBy({
            by: ["deviceUserId"],
            where: { organizationId, deviceUserId: { in: deviceUserIds } },
            _max: { punchedAt: true },
          });
    const lastPunchByUser = new Map(
      lastPunches.map((row) => [row.deviceUserId, row._max.punchedAt ?? null]),
    );

    const rows = mappings.map((m) => ({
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
      lastPunchAt: lastPunchByUser.get(m.deviceUserId) ?? null,
    }));

    rows.sort((a, b) => {
      const aPunch = a.lastPunchAt?.getTime() ?? 0;
      const bPunch = b.lastPunchAt?.getTime() ?? 0;
      if (bPunch !== aPunch) return bPunch - aPunch;
      return b.createdAt.getTime() - a.createdAt.getTime();
    });

    res.json({
      success: true,
      data: rows,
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

    const nameSync = await queueDeviceUserNameSync(
      organizationId,
      parsed.deviceUserId,
      parsed.membershipId,
    );

    void processPendingPunches(organizationId);

    res.status(201).json({
      success: true,
      message:
        nameSync.queued > 0
          ? "Mapping saved, past punches queued, and name sync queued to biometric machine."
          : "Mapping saved and past punches queued for processing.",
      data: { ...mapping, nameSync },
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

    const nameSyncNote =
      result.nameSync.queued > 0
        ? " Name sync queued to biometric machine."
        : result.nameSync.skippedReason
          ? ` Name sync skipped (${result.nameSync.skippedReason}).`
          : "";

    res.json({
      success: true,
      message: `Employee mapped. Processed ${result.processed} punches.${nameSyncNote}`,
      data: result,
    });
  }),
);

const bulkMapSchema = z.object({
  items: z
    .array(
      z.object({
        deviceUserId: z.string().trim().min(1).max(64),
        membershipId: z.string().trim().min(1),
      }),
    )
    .min(1)
    .max(200),
});

/**
 * POST /api/org/attendance/biometric/unmatched/map-bulk
 * Bulk maps unmatched machine IDs to employees and reprocesses pending punches.
 */
biometricRouter.post(
  "/unmatched/map-bulk",
  requirePermission("attendance.biometric_manage"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const parsed = bulkMapSchema.parse(req.body);

    const requestedMemberIds = [...new Set(parsed.items.map((it) => it.membershipId))];
    const validMembers = await prisma.membership.findMany({
      where: {
        id: { in: requestedMemberIds },
        organizationId,
      },
      select: { id: true },
    });
    const validMemberIdSet = new Set(validMembers.map((m) => m.id));
    const invalid = requestedMemberIds.filter((id) => !validMemberIdSet.has(id));
    if (invalid.length > 0) {
      res.status(404).json({
        success: false,
        message: "One or more employees not found in this organization.",
      });
      return;
    }

    let nameSyncQueued = 0;
    for (const item of parsed.items) {
      await prisma.biometricUserMapping.upsert({
        where: {
          organizationId_deviceUserId: {
            organizationId,
            deviceUserId: item.deviceUserId,
          },
        },
        create: {
          organizationId,
          deviceUserId: item.deviceUserId,
          membershipId: item.membershipId,
        },
        update: {
          membershipId: item.membershipId,
        },
      });

      await prisma.biometricPunch.updateMany({
        where: {
          organizationId,
          deviceUserId: item.deviceUserId,
          status: "unmatched",
        },
        data: {
          membershipId: item.membershipId,
          status: "pending",
        },
      });

      const nameSync = await queueDeviceUserNameSync(
        organizationId,
        item.deviceUserId,
        item.membershipId,
      );
      nameSyncQueued += nameSync.queued;
    }

    const result = await processPendingPunches(organizationId);

    const nameSyncNote =
      nameSyncQueued > 0
        ? " Name sync queued to biometric machines."
        : " Name sync was not queued (no eligible devices or display name).";

    res.json({
      success: true,
      message: `Mapped ${parsed.items.length} employee(s). Processed ${result.processed} punches.${nameSyncNote}`,
      data: { ...result, nameSyncQueued },
    });
  }),
);

function parseFilterDate(
  val: string | undefined,
  timeZone: string,
  isEnd = false,
): Date | undefined {
  if (!val || !val.trim()) return undefined;
  const trimmed = val.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return isEnd ? endOfDayInTimeZone(trimmed, timeZone) : startOfDayInTimeZone(trimmed, timeZone);
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function buildPunchesWhere(
  organizationId: string,
  query: Record<string, unknown>,
  timeZone: string,
) {
  const statuses = query.status
    ? String(query.status)
        .split(",")
        .map((value) => value.trim())
        .filter(Boolean)
    : [];
  const deviceId = query.deviceId ? String(query.deviceId) : undefined;
  const membershipId = query.membershipId ? String(query.membershipId) : undefined;
  const deviceUserId = query.deviceUserId ? String(query.deviceUserId) : undefined;
  const q = query.q ? String(query.q).trim() : undefined;

  const fromDate = parseFilterDate(query.from ? String(query.from) : undefined, timeZone, false);
  const toDate = parseFilterDate(query.to ? String(query.to) : undefined, timeZone, true);

  const where: Record<string, unknown> = {
    organizationId,
    ...(statuses.length === 1 ? { status: statuses[0] } : {}),
    ...(statuses.length > 1 ? { status: { in: statuses } } : {}),
    ...(deviceId ? { deviceId } : {}),
    ...(membershipId ? { membershipId } : {}),
    ...(deviceUserId ? { deviceUserId } : {}),
  };

  if (fromDate || toDate) {
    where.punchedAt = {
      ...(fromDate ? { gte: fromDate } : {}),
      ...(toDate ? { lte: toDate } : {}),
    };
  }

  if (q) {
    where.OR = [
      { deviceUserId: { contains: q } },
      { membership: { employeeNumber: { contains: q } } },
      { membership: { user: { firstName: { contains: q } } } },
      { membership: { user: { lastName: { contains: q } } } },
      { device: { name: { contains: q } } },
      { device: { serialNumber: { contains: q } } },
    ];
  }

  return where;
}

/**
 * GET /api/org/attendance/biometric/punches
 * Lists raw punches log with filtering and pagination.
 */
biometricRouter.get(
  "/punches",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { timezone: true },
    });
    const timeZone = org?.timezone || "Asia/Kolkata";
    const where = buildPunchesWhere(organizationId, req.query, timeZone);

    const limit = Math.min(Math.max(parseInt(String(req.query.limit || "50"), 10) || 50, 1), 200);
    const offset = Math.max(parseInt(String(req.query.offset || "0"), 10) || 0, 0);

    const [total, rows, punchSettings] = await Promise.all([
      prisma.biometricPunch.count({ where }),
      prisma.biometricPunch.findMany({
        where,
        include: {
          device: { select: { id: true, name: true, serialNumber: true } },
          membership: {
            select: {
              id: true,
              employeeNumber: true,
              department: { select: { name: true } },
              user: { select: { firstName: true, lastName: true, email: true } },
            },
          },
        },
        orderBy: { punchedAt: "desc" },
        take: limit,
        skip: offset,
      }),
      prisma.biometricSettings.findUnique({
        where: { organizationId },
        select: { pairingMode: true },
      }),
    ]);

    const togglePairing = punchSettings?.pairingMode !== "device";

    res.json({
      success: true,
      data: {
        total,
        limit,
        offset,
        punches: rows.map((p) => ({
          id: p.id,
          deviceUserId: p.deviceUserId,
          deviceId: p.deviceId,
          deviceName: p.device.name,
          deviceSerialNumber: p.device.serialNumber,
          punchedAt: p.punchedAt,
          deviceLocalTime: p.deviceLocalTime,
          inOutMode: p.inOutMode,
          directionLabel: togglePairing
            ? "Punch"
            : p.inOutMode === 0
              ? "Check In"
              : p.inOutMode === 1
                ? "Check Out"
                : "Break/Other",
          verifyMode: p.verifyMode,
          status: p.status,
          failureReason: p.failureReason,
          employeeName: p.membership
            ? `${p.membership.user.firstName} ${p.membership.user.lastName}`.trim()
            : null,
          employeeNumber: p.membership?.employeeNumber ?? null,
          department: p.membership?.department?.name ?? null,
          membershipId: p.membershipId,
          processedAt: p.processedAt,
        })),
      },
    });
  }),
);

/**
 * GET /api/org/attendance/biometric/punches/export
 * Exports punches to CSV with the given filters.
 */
biometricRouter.get(
  "/punches/export",
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const organizationId = req.organizationId!;
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { timezone: true },
    });
    const timeZone = org?.timezone || "Asia/Kolkata";
    const where = buildPunchesWhere(organizationId, req.query, timeZone);

    const rows = await prisma.biometricPunch.findMany({
      where,
      include: {
        device: { select: { name: true, serialNumber: true } },
        membership: {
          select: {
            employeeNumber: true,
            user: { select: { firstName: true, lastName: true } },
          },
        },
      },
      orderBy: { punchedAt: "desc" },
      take: 10_000,
    });

    const escapeCsv = (val: unknown): string => {
      if (val === null || val === undefined) return '""';
      const str = String(val).replace(/"/g, '""');
      return `"${str}"`;
    };

    const headers = [
      "Punched At (UTC)",
      "Device Local Time",
      "Machine User ID",
      "Employee Number",
      "Employee Name",
      "Device Name",
      "Device Serial",
      "Direction",
      "Verify Mode",
      "Status",
      "Failure Reason",
      "Processed At (UTC)",
    ];

    const lines = [headers.join(",")];
    for (const p of rows) {
      const empName = p.membership
        ? `${p.membership.user.firstName} ${p.membership.user.lastName}`.trim()
        : "";
      const directionLabel =
        p.inOutMode === 0 ? "Check In" : p.inOutMode === 1 ? "Check Out" : "Break/Other";

      lines.push(
        [
          escapeCsv(p.punchedAt.toISOString()),
          escapeCsv(p.deviceLocalTime),
          escapeCsv(p.deviceUserId),
          escapeCsv(p.membership?.employeeNumber ?? ""),
          escapeCsv(empName),
          escapeCsv(p.device.name),
          escapeCsv(p.device.serialNumber),
          escapeCsv(directionLabel),
          escapeCsv(p.verifyMode),
          escapeCsv(p.status),
          escapeCsv(p.failureReason ?? ""),
          escapeCsv(p.processedAt ? p.processedAt.toISOString() : ""),
        ].join(","),
      );
    }

    const todayStr = todayInTimeZone(timeZone, new Date());
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="biometric-punches-${todayStr}.csv"`,
    );
    res.send(lines.join("\r\n"));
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
      pairingMode: "toggle",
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
        pairingMode: parsed.pairingMode ?? "toggle",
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
