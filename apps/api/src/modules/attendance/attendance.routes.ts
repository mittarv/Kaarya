import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import {
  canSelfDecideRequest,
  shouldAutoApproveSelfRequest,
  shouldExcludeOwnFromQueue,
} from "../../lib/approval-policy.js";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { directoryPageBounds } from "../../lib/people-directory-query.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { toDate } from "../../lib/date-only.js";
import { historyLabel, listScope, loadEarlierEmployment } from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireOrgMember,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { attendanceUploadRouter } from "./attendance-upload.routes.js";
import biometricRouter from "./biometric/biometric.routes.js";
import { todayInTimeZone } from "./attendance-day-engine.js";
import { averageWorkingHours, shiftWorkingMinutes } from "./attendance-average.js";
import * as attendanceService from "./attendance.service.js";
import {
  serializeAttendanceRecord,
  serializeCompOffCredit,
  serializeRegularization,
} from "./serialize-attendance.js";
import {
  parseBulkCorrect,
  parseCompOffConsume,
  parseCompOffCredit,
  parseCreateRegularization,
  parseListQuery,
  parsePunch,
  parseRegularizationDecision,
  parseSubmitMissedCheckout,
} from "./attendance.validation.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("attendance"));
router.use("/upload", attendanceUploadRouter);
router.use("/biometric", biometricRouter);

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const viewerFromReq = (req: AuthedRequest) => loadDirectoryViewer(req);

const membershipIdsForScope = async (
  req: AuthedRequest,
  permission: "attendance.view" | "attendance.approve" | "attendance.correct" | "attendance.export",
) => {
  const viewer = await viewerFromReq(req);
  if (!viewer) return { scope: "SELF" as const, membershipIds: [] as string[] };

  const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
  const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
  if (!filter) {
    return { scope, membershipIds: null as string[] | null };
  }
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, ...filter },
    select: { id: true },
  });
  return { scope, membershipIds: rows.map((row) => row.id) };
};

const actorMembershipId = (req: AuthedRequest) => req.membershipId || null;

const payrollFromReq = (req: AuthedRequest, body: { payrollOverrideReason?: string | null }) => ({
  grantedPermissions: req.permissions,
  payrollOverrideReason: body.payrollOverrideReason,
  actorUserId: req.user?.id,
  actorName: actorDisplayName(req.user) ?? "Unknown",
});

const AVERAGE_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/org/attendance — team records (scoped) */
router.get(
  "/",
  requireAuth,
  requirePermission("attendance.view"),
  runAsync(async (req, res) => {
    const parsed = parseListQuery(req.query as Record<string, unknown>);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "attendance.view");
    let scopedIds = membershipIds;
    if (parsed.values.membershipId) {
      if (membershipIds && !membershipIds.includes(parsed.values.membershipId)) {
        res.status(403).json({ success: false, message: "Outside your attendance access scope." });
        return;
      }
      scopedIds = [parsed.values.membershipId];
    }
    const { membershipId, departmentId, search } = parsed.values;
    // A department or search filter is about people here, so it leaves the earlier entity out.
    const earlier =
      membershipId && !departmentId && !search
        ? await loadEarlierEmployment(prisma, req.organizationId!, membershipId)
        : [];
    const { page, perPage, skip, take } = directoryPageBounds(
      parsed.values.page,
      parsed.values.perPage,
    );
    const timeZone = await attendanceService.orgTimeZone(req.organizationId!);
    const today = todayInTimeZone(timeZone);
    const { total, rows, statusCounts } = await attendanceService.listRecords({
      organizationId: req.organizationId!,
      membershipIds: scopedIds,
      earlier,
      departmentId: parsed.values.departmentId,
      from: parsed.values.from,
      to: parsed.values.to,
      status: parsed.values.status,
      shiftTypeId: parsed.values.shiftTypeId,
      search: parsed.values.search,
      includeStatusCounts: parsed.values.includeStatusCounts === "true",
      sortBy: parsed.values.sortBy,
      skip,
      take,
    });
    res.json({
      success: true,
      data: rows.map((row) => ({
        ...serializeAttendanceRecord(row, { today, timeZone }),
        ...historyLabel(earlier, row.organizationId, membershipId ?? null),
      })),
      ...(statusCounts ? { statusCounts } : {}),
      pagination: {
        page,
        perPage,
        total,
        totalPages: Math.max(1, Math.ceil(total / perPage)),
      },
    });
  }),
);

/** GET /api/org/attendance/me */
router.get(
  "/me",
  requireAuth,
  requireAnyPermission(
    "space.view",
    "attendance.create",
    "attendance.view",
    "leave.create",
    "leave.view",
    "leave.approve",
    "attendance.approve",
  ),
  requireOrgMember,
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.status(403).json({
        success: false,
        message: "Onboard as an employee before using personal attendance.",
      });
      return;
    }
    const parsed = parseListQuery({
      ...req.query,
      membershipId: req.membershipId,
    } as Record<string, unknown>);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const { page, perPage, skip, take } = directoryPageBounds(
      parsed.values.page,
      parsed.values.perPage,
    );
    const timeZone = await attendanceService.orgTimeZone(req.organizationId!);
    const today = todayInTimeZone(timeZone);
    const earlier = await loadEarlierEmployment(prisma, req.organizationId!, req.membershipId);
    const { total, rows } = await attendanceService.listRecords({
      organizationId: req.organizationId!,
      membershipIds: [req.membershipId],
      earlier,
      from: parsed.values.from,
      to: parsed.values.to,
      status: parsed.values.status,
      shiftTypeId: parsed.values.shiftTypeId,
      skip,
      take,
    });
    res.json({
      success: true,
      data: rows.map((row) => ({
        ...serializeAttendanceRecord(row, { today, timeZone }),
        ...historyLabel(earlier, row.organizationId, req.membershipId!),
      })),
      pagination: {
        page,
        perPage,
        total,
        totalPages: Math.max(1, Math.ceil(total / perPage)),
      },
    });
  }),
);

/**
 * GET /api/org/attendance/average-hours?membershipId=&from=&to=
 * Average hours per worked day. Team averages and other employees' records require attendance.view
 * and are limited to the reviewer's attendance scope.
 */
router.get(
  "/average-hours",
  requireAuth,
  requireAnyPermission(
    "space.view",
    "attendance.create",
    "attendance.view",
    "leave.create",
    "leave.view",
    "leave.approve",
    "attendance.approve",
  ),
  requireOrgMember,
  runAsync(async (req, res) => {
    const query = req.query as Record<string, unknown>;
    const from = typeof query.from === "string" ? query.from : "";
    const to = typeof query.to === "string" ? query.to : "";
    if (!AVERAGE_DATE.test(from) || !AVERAGE_DATE.test(to) || from > to) {
      res.status(400).json({
        success: false,
        message: "Choose a valid date range.",
        code: "validation_error",
      });
      return;
    }
    const team = query.scope === "team";
    if (team && (query.membershipId || from.slice(0, 7) !== to.slice(0, 7))) {
      res.status(400).json({ success: false, message: "Choose one month for the team average." });
      return;
    }
    const membershipId = team
      ? undefined
      : typeof query.membershipId === "string" && query.membershipId
        ? query.membershipId
        : req.membershipId;
    if (!team && !membershipId) {
      res.status(403).json({
        success: false,
        message: "Onboard as an employee before using personal attendance.",
      });
      return;
    }
    let scopedIds: string[] | null = membershipId ? [membershipId] : null;
    if (team || membershipId !== req.membershipId) {
      if (!(req.permissions || []).includes("attendance.view")) {
        res.status(403).json({ success: false, message: "Outside your attendance access scope." });
        return;
      }
      const { membershipIds } = await membershipIdsForScope(req, "attendance.view");
      if (membershipId && membershipIds && !membershipIds.includes(membershipId)) {
        res.status(403).json({ success: false, message: "Outside your attendance access scope." });
        return;
      }
      if (team) scopedIds = membershipIds;
    }
    const membership = membershipId
      ? await prisma.membership.findFirst({
          where: { id: membershipId, organizationId: req.organizationId! },
          select: {
            shiftType: { select: { startTime: true, endTime: true, breakMinutes: true } },
          },
        })
      : null;
    if (!team && !membership) {
      res.status(404).json({ success: false, message: "Employee not found." });
      return;
    }
    const earlier = membershipId
      ? await loadEarlierEmployment(prisma, req.organizationId!, membershipId)
      : [];
    const [timeZone, rows] = await Promise.all([
      attendanceService.orgTimeZone(req.organizationId!),
      prisma.attendanceRecord.findMany({
        where: {
          ...listScope(
            { organizationId: req.organizationId!, membershipIds: scopedIds, earlier },
            (before) => ({ workDate: { lt: before } }),
          ),
          workDate: { gte: toDate(from), lte: toDate(to) },
        },
        select: {
          workDate: true,
          status: true,
          checkIn: true,
          checkOut: true,
          segments: { select: { checkIn: true, checkOut: true } },
        },
      }),
    ]);
    const result = averageWorkingHours(
      rows.map((row) => ({
        workDate: row.workDate.toISOString().slice(0, 10),
        status: row.status,
        checkIn: row.checkIn,
        checkOut: row.checkOut,
        segments: row.segments,
      })),
      todayInTimeZone(timeZone),
    );
    const shiftMinutes = shiftWorkingMinutes(membership?.shiftType);
    res.json({
      success: true,
      data: {
        ...result,
        shiftMinutes,
        belowShift:
          result.averageMinutes !== null &&
          shiftMinutes !== null &&
          result.averageMinutes < shiftMinutes,
      },
    });
  }),
);

/** GET /api/org/attendance/missed-checkout — oldest eligible missed check-out for current member */
router.get(
  "/missed-checkout",
  requireAuth,
  requireAnyPermission(
    "space.view",
    "attendance.create",
    "attendance.view",
    "leave.create",
    "leave.view",
    "leave.approve",
    "attendance.approve",
  ),
  requireOrgMember,
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.json({ success: true, data: null });
      return;
    }
    const result = await attendanceService.getOldestMissedCheckout({
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
    });
    if (!result) {
      res.json({ success: true, data: null });
      return;
    }
    res.json({
      success: true,
      data: {
        record: serializeAttendanceRecord(result.record, {
          today: result.today,
          timeZone: result.timeZone,
        }),
        openCheckIn: result.openCheckIn.toISOString(),
        remainingCount: result.remainingCount,
        fixBy: result.fixBy,
        punches: result.punches.map((punch) => ({
          punchedAt: punch.punchedAt.toISOString(),
          status: punch.status,
        })),
        timeZone: result.timeZone,
      },
    });
  }),
);

/** POST /api/org/attendance/missed-checkout — direct correction for a missed check-out (no approval) */
router.post(
  "/missed-checkout",
  requireAuth,
  requireAnyPermission(
    "space.view",
    "attendance.create",
    "attendance.view",
    "leave.create",
    "leave.view",
    "leave.approve",
    "attendance.approve",
  ),
  requireOrgMember,
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.status(403).json({
        success: false,
        message: "Onboard as an employee before submitting attendance corrections.",
      });
      return;
    }
    const parsed = parseSubmitMissedCheckout(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const result = await attendanceService.submitMissedCheckout({
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user) ?? "Unknown",
      attendanceRecordId: parsed.values.attendanceRecordId,
      checkOut: parsed.values.checkOut,
      reason: parsed.values.reason,
    });
    res.json({
      success: true,
      data: serializeAttendanceRecord(result.record, {
        today: result.today,
        timeZone: result.timeZone,
      }),
    });
  }),
);

/** POST /api/org/attendance/punch */
router.post(
  "/punch",
  requireAuth,
  requireAnyPermission(
    "space.view",
    "attendance.create",
    "attendance.view",
    "leave.create",
    "leave.view",
    "leave.approve",
    "attendance.approve",
  ),
  requireOrgMember,
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.status(403).json({
        success: false,
        message: "Onboard as an employee before punching attendance.",
      });
      return;
    }
    const parsed = parsePunch(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }
    const row = await attendanceService.punchToday({
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
      action: parsed.values.action,
      payroll: payrollFromReq(req, parsed.values),
    });
    const timeZone = await attendanceService.orgTimeZone(req.organizationId!);
    res.status(201).json({
      success: true,
      data: serializeAttendanceRecord(row, { today: todayInTimeZone(timeZone), timeZone }),
    });
  }),
);

/** POST /api/org/attendance/regularizations */
router.post(
  "/regularizations",
  requireAuth,
  requireAnyPermission("space.view", "attendance.create", "attendance.view"),
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.status(403).json({
        success: false,
        message: "Onboard as an employee before requesting attendance corrections.",
      });
      return;
    }
    const parsed = parseCreateRegularization(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const row = await attendanceService.createRegularization({
      organizationId: req.organizationId!,
      membershipId: req.membershipId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      attendanceRecordId: parsed.values.attendanceRecordId,
      workDate: parsed.values.workDate,
      proposedCheckIn: parsed.values.proposedCheckIn,
      proposedCheckOut: parsed.values.proposedCheckOut,
      proposedStatus: parsed.values.proposedStatus,
      reason: parsed.values.reason,
      payroll: payrollFromReq(req, parsed.values),
      autoApproveSelf: await shouldAutoApproveSelfRequest(prisma, req, req.membershipId),
    });
    res.status(201).json({ success: true, data: serializeRegularization(row) });
  }),
);

/** GET /api/org/attendance/regularizations/me */
router.get(
  "/regularizations/me",
  requireAuth,
  requireAnyPermission("space.view", "attendance.create", "attendance.view"),
  runAsync(async (req, res) => {
    if (!req.membershipId) {
      res.json({ success: true, data: [] });
      return;
    }
    const membershipId = req.membershipId;
    const earlier = await loadEarlierEmployment(prisma, req.organizationId!, membershipId);
    const rows = await attendanceService.listMyRegularizations({
      organizationId: req.organizationId!,
      membershipId,
      earlier,
    });
    res.json({
      success: true,
      data: rows.map((row) => ({
        ...serializeRegularization(row),
        ...historyLabel(earlier, row.organizationId, membershipId),
      })),
    });
  }),
);

/** GET /api/org/attendance/pending-approvals */
router.get(
  "/pending-approvals",
  requireAuth,
  requirePermission("attendance.approve"),
  runAsync(async (req, res) => {
    const { membershipIds } = await membershipIdsForScope(req, "attendance.approve");
    const [rows, excludeOwn] = await Promise.all([
      attendanceService.listPendingRegularizations({
        organizationId: req.organizationId!,
        membershipIds,
      }),
      shouldExcludeOwnFromQueue(prisma, req),
    ]);
    const visible =
      excludeOwn && req.membershipId
        ? rows.filter((row) => row.membershipId !== req.membershipId)
        : rows;
    res.json({ success: true, data: visible.map(serializeRegularization) });
  }),
);

/** POST /api/org/attendance/regularizations/:id/decide */
router.post(
  "/regularizations/:id/decide",
  requireAuth,
  requirePermission("attendance.approve"),
  runAsync(async (req, res) => {
    const parsed = parseRegularizationDecision(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const existing = await prisma.attendanceRegularizationRequest.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId! },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Regularization request not found." });
      return;
    }
    if (!(await canSelfDecideRequest(prisma, req, { membershipId: existing.membershipId }))) {
      res.status(403).json({
        success: false,
        message: "You cannot approve or reject your own regularization request.",
      });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "attendance.approve");
    if (membershipIds && !membershipIds.includes(existing.membershipId)) {
      res.status(403).json({ success: false, message: "Outside your approval scope." });
      return;
    }
    const row = await attendanceService.decideRegularization({
      organizationId: req.organizationId!,
      regularizationId: existing.id,
      approverMembershipId: actorMembershipId(req),
      approverUserId: req.user!.id,
      approverName: actorDisplayName(req.user) ?? "Unknown",
      decision: parsed.values.decision,
      decisionNote: parsed.values.decisionNote,
      payroll: payrollFromReq(req, parsed.values),
    });
    res.json({ success: true, data: serializeRegularization(row) });
  }),
);

/** POST /api/org/attendance/bulk-correct */
router.post(
  "/bulk-correct",
  requireAuth,
  requirePermission("attendance.correct"),
  runAsync(async (req, res) => {
    const parsed = parseBulkCorrect(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "attendance.correct");
    if (membershipIds) {
      for (const item of parsed.values.corrections) {
        const record = await prisma.attendanceRecord.findFirst({
          where: { id: item.recordId, organizationId: req.organizationId! },
          select: { membershipId: true },
        });
        if (!record || !membershipIds.includes(record.membershipId)) {
          res.status(403).json({ success: false, message: "Outside your correction scope." });
          return;
        }
      }
    }
    const result = await attendanceService.bulkCorrect({
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorMembershipId: req.membershipId ?? null,
      actorName: actorDisplayName(req.user) ?? "Unknown",
      reason: parsed.values.reason,
      corrections: parsed.values.corrections,
      payroll: payrollFromReq(req, parsed.values),
    });
    res.json({ success: true, data: result });
  }),
);

/** GET /api/org/attendance/export */
router.get(
  "/export",
  requireAuth,
  requirePermission("attendance.export"),
  runAsync(async (req, res) => {
    const from = typeof req.query.from === "string" ? req.query.from : undefined;
    const to = typeof req.query.to === "string" ? req.query.to : undefined;
    const requestedMembershipId = req.query.membershipId;
    if (
      requestedMembershipId !== undefined &&
      (typeof requestedMembershipId !== "string" || !requestedMembershipId.trim())
    ) {
      res.status(400).json({
        success: false,
        message: "Invalid employee selection.",
        code: "validation_error",
      });
      return;
    }
    const { membershipIds } = await membershipIdsForScope(req, "attendance.export");
    const selectedMembershipId =
      typeof requestedMembershipId === "string" ? requestedMembershipId.trim() : undefined;
    const scopedMembershipIds = selectedMembershipId
      ? membershipIds === null
        ? [selectedMembershipId]
        : membershipIds.includes(selectedMembershipId)
          ? [selectedMembershipId]
          : []
      : membershipIds;
    const rows = await attendanceService.listRecordsForExport({
      organizationId: req.organizationId!,
      earlier:
        selectedMembershipId && scopedMembershipIds?.length
          ? await loadEarlierEmployment(prisma, req.organizationId!, selectedMembershipId)
          : [],
      membershipIds: scopedMembershipIds,
      from,
      to,
    });
    const header = [
      "workDate",
      "employeeNumber",
      "employeeName",
      "status",
      "checkIn",
      "checkOut",
      "workedMinutes",
      "shiftCode",
    ];
    const timeZone = await attendanceService.orgTimeZone(req.organizationId!);
    const today = todayInTimeZone(timeZone);
    const lines = rows.map((row) => {
      const serialized = serializeAttendanceRecord(row, { today, timeZone });
      return [
        serialized.workDate,
        serialized.membership?.employeeNumber ?? "",
        serialized.membership?.name ?? "",
        serialized.status,
        serialized.checkIn ?? "",
        serialized.checkOut ?? "",
        serialized.workedMinutes ?? "",
        serialized.shiftType?.code ?? "",
      ]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(",");
    });
    const csv = [header.join(","), ...lines].join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="attendance-export.csv"');
    res.send(csv);
  }),
);

/** POST /api/org/attendance/comp-off/credit */
router.post(
  "/comp-off/credit",
  requireAuth,
  requirePermission("attendance.correct"),
  runAsync(async (req, res) => {
    const parsed = parseCompOffCredit(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const targetMembershipId = parsed.values.membershipId ?? req.membershipId;
    if (!targetMembershipId) {
      res.status(400).json({
        success: false,
        message: "Select a team member to credit comp-off for.",
        code: "validation_error",
      });
      return;
    }
    if (targetMembershipId !== req.membershipId) {
      const { membershipIds } = await membershipIdsForScope(req, "attendance.correct");
      if (membershipIds && !membershipIds.includes(targetMembershipId)) {
        res.status(403).json({ success: false, message: "Outside your correction scope." });
        return;
      }
    }
    const row = await attendanceService.creditCompOff({
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user) ?? "Unknown",
      actorMembershipId: actorMembershipId(req),
      membershipId: targetMembershipId,
      leaveTypeId: parsed.values.leaveTypeId,
      sourceWorkDate: parsed.values.sourceWorkDate,
      amount: parsed.values.amount,
      sourceNote: parsed.values.sourceNote,
      attendanceRecordId: parsed.values.attendanceRecordId,
      payroll: payrollFromReq(req, parsed.values),
    });
    res.status(201).json({ success: true, data: serializeCompOffCredit(row) });
  }),
);

/** POST /api/org/attendance/comp-off/consume */
router.post(
  "/comp-off/consume",
  requireAuth,
  requirePermission("leave.approve"),
  runAsync(async (req, res) => {
    const parsed = parseCompOffConsume(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message, code: "validation_error" });
      return;
    }
    const result = await attendanceService.consumeCompOffForLeave({
      organizationId: req.organizationId!,
      leaveRequestId: parsed.values.leaveRequestId,
      compOffCreditIds: parsed.values.compOffCreditIds,
    });
    res.json({ success: true, data: result });
  }),
);

const payrollLockGuards = [
  requireAuth,
  requireAnyPermission(
    "leave.payroll_exception",
    "attendance.payroll_exception",
    "payroll.edit",
    "policies.configure",
  ),
] as const;

/** GET /api/org/attendance/payroll-locks */
router.get(
  "/payroll-locks",
  ...payrollLockGuards,
  runAsync(async (req, res) => {
    const rows = await prisma.payrollPeriodLock.findMany({
      where: { organizationId: req.organizationId! },
      orderBy: [{ startDate: "desc" }],
    });
    res.json({
      success: true,
      data: rows.map((row) => ({
        id: row.id,
        periodName: row.periodName,
        startDate: row.startDate.toISOString().slice(0, 10),
        endDate: row.endDate.toISOString().slice(0, 10),
        locked: row.locked,
        blockLeaveRequests: row.blockLeaveRequests,
        lockedAt: row.lockedAt.toISOString(),
        unlockReason: row.unlockReason,
        unlockedAt: row.unlockedAt?.toISOString() ?? null,
      })),
    });
  }),
);

/** POST /api/org/attendance/payroll-locks */
router.post(
  "/payroll-locks",
  ...payrollLockGuards,
  runAsync(async (req, res) => {
    const periodName = typeof req.body?.periodName === "string" ? req.body.periodName.trim() : "";
    const startDate = typeof req.body?.startDate === "string" ? req.body.startDate.trim() : "";
    const endDate = typeof req.body?.endDate === "string" ? req.body.endDate.trim() : "";
    const blockLeaveRequests = req.body?.blockLeaveRequests === true;
    if (
      req.body?.blockLeaveRequests !== undefined &&
      typeof req.body.blockLeaveRequests !== "boolean"
    ) {
      res.status(400).json({ success: false, message: "blockLeaveRequests must be a boolean." });
      return;
    }
    if (
      !periodName ||
      !/^\d{4}-\d{2}-\d{2}$/.test(startDate) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(endDate)
    ) {
      res.status(400).json({
        success: false,
        message: "periodName, startDate, and endDate (YYYY-MM-DD) are required.",
      });
      return;
    }
    if (endDate < startDate) {
      res.status(400).json({ success: false, message: "endDate must be on or after startDate." });
      return;
    }
    const overlap = await prisma.payrollPeriodLock.findFirst({
      where: {
        organizationId: req.organizationId!,
        locked: true,
        startDate: { lte: new Date(`${endDate}T00:00:00.000Z`) },
        endDate: { gte: new Date(`${startDate}T00:00:00.000Z`) },
      },
      select: { id: true, periodName: true },
    });
    if (overlap) {
      res.status(409).json({
        success: false,
        message: `Overlaps locked period "${overlap.periodName}".`,
      });
      return;
    }
    const row = await prisma.payrollPeriodLock.create({
      data: {
        organizationId: req.organizationId!,
        periodName,
        startDate: new Date(`${startDate}T00:00:00.000Z`),
        endDate: new Date(`${endDate}T00:00:00.000Z`),
        blockLeaveRequests,
        locked: true,
        lockedById: req.user!.id,
      },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "CREATE",
      entityType: "payroll_period_lock",
      entityId: row.id,
      feature: "attendance",
      description: `Locked payroll period ${periodName} (${startDate}–${endDate}); new leave requests ${blockLeaveRequests ? "blocked" : "allowed"}.`,
      metadata: { blockLeaveRequests },
    });
    res.status(201).json({
      success: true,
      data: {
        id: row.id,
        periodName: row.periodName,
        startDate,
        endDate,
        locked: true,
        blockLeaveRequests,
      },
    });
  }),
);

/** PATCH /api/org/attendance/payroll-locks/:id — unlock */
router.patch(
  "/payroll-locks/:id",
  ...payrollLockGuards,
  runAsync(async (req, res) => {
    const unlockReason =
      typeof req.body?.unlockReason === "string" ? req.body.unlockReason.trim() : "";
    if (!unlockReason) {
      res.status(400).json({ success: false, message: "unlockReason is required." });
      return;
    }
    const existing = await prisma.payrollPeriodLock.findFirst({
      where: { id: paramId(req.params.id), organizationId: req.organizationId! },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Payroll lock not found." });
      return;
    }
    const row = await prisma.payrollPeriodLock.update({
      where: { id: existing.id },
      data: {
        locked: false,
        unlockReason,
        unlockedById: req.user!.id,
        unlockedAt: new Date(),
      },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "payroll_period_lock",
      entityId: row.id,
      feature: "attendance",
      description: `Unlocked payroll period ${row.periodName}.`,
      metadata: { unlockReason },
    });
    res.json({
      success: true,
      data: {
        id: row.id,
        periodName: row.periodName,
        locked: false,
        unlockReason: row.unlockReason,
      },
    });
  }),
);

export default router;
