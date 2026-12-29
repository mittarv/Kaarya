import { Router } from "express";
import { z } from "zod";
import { normalizeNameKey } from "../../lib/names.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { requireAuth, requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { LEAVE_MESSAGES } from "../leave/leave.constants.js";
import { planLeaveReset } from "../leave/leave-cycle.js";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";

const router = Router();
const readPolicies = [
  requireAuth,
  requireAnyPermission(
    "space.view",
    "leave.view",
    "leave.create",
    "leave.approve",
    "leave.edit",
    "attendance.view",
    "people.read",
    "structure.view",
    "structure.manage",
    "policies.configure",
  ),
] as const;
const leaveAdmin = [requireAuth, requireAnyPermission("leave.edit", "policies.configure")] as const;
const shiftAdmin = [
  requireAuth,
  requireAnyPermission("attendance.configure", "policies.configure"),
] as const;

const optionalText = z.string().trim().max(500).optional().nullable();
const statusSchema = z.enum(["active", "inactive"]);

const lateMarkRuleSchema = z.object({
  v: z.literal(1),
  graceMinutes: z.number().int().min(0).max(120),
  afterMarksLate: z.number().int().min(1).max(10),
  afterMarksAbsent: z.number().int().min(1).max(20).optional(),
});

const overtimeRuleSchema = z.object({
  v: z.literal(1),
  minMinutes: z.number().int().min(0).max(240),
  rounding: z.enum(["none", "15", "30", "60"]),
  multiplier: z.number().min(0.5).max(4),
});

const leaveTypeSchema = z.object({
  name: z.string().trim().min(1).max(191),
  code: z.string().trim().min(1).max(32),
  description: optionalText,
  paid: z.boolean(),
  annualAllowance: z.number().int().min(0).max(366),
  minNoticeDays: z.number().int().min(0).max(366).optional().nullable(),
  carryForward: z.boolean(),
  maxCarryForward: z.number().int().min(0).max(366).optional().nullable(),
  negativeBalanceAllowed: z.boolean().optional(),
  halfDayAllowed: z.boolean().optional(),
  compOff: z.boolean().optional(),
  compOffValidityDays: z.number().int().min(1).max(366).optional(),
  accrualFrequency: z.enum(["yearly", "quarterly", "monthly"]).optional().nullable(),
  /** Null grants the allowance once per leave year. 1–366 grants it again every that many days. */
  resetIntervalDays: z.number().int().min(1).max(366).nullable().optional(),
  status: statusSchema.optional(),
});

/** Overnight shifts: endTime may be before startTime (shift ends the next calendar day). */
const shiftSchema = z.object({
  name: z.string().trim().min(1).max(191),
  code: z.string().trim().min(1).max(32),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1),
  breakMinutes: z.number().int().min(0).max(480),
  lateMarkRule: lateMarkRuleSchema.optional().nullable(),
  overtimeRule: overtimeRuleSchema.optional().nullable(),
  status: statusSchema.optional(),
});

const IDENTICAL_SHIFT_TIMES_MESSAGE = "Start time and end time cannot be the same.";
const DUPLICATE_SHIFT_TIMINGS_MESSAGE =
  "A shift with these timings already exists. Please choose different shift timings.";
const DUPLICATE_SHIFT_NAME_MESSAGE = "A shift with this name already exists.";
const DUPLICATE_SHIFT_CODE_MESSAGE = "A shift with this code already exists.";

const shiftUniqueConstraintMessage = (error: unknown): string | null => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
    return null;
  }
  const target = Array.isArray(error.meta?.target)
    ? error.meta.target.join(",")
    : String(error.meta?.target ?? "");
  if (target.includes("code")) return DUPLICATE_SHIFT_CODE_MESSAGE;
  if (target.includes("name")) return DUPLICATE_SHIFT_NAME_MESSAGE;
  return DUPLICATE_SHIFT_NAME_MESSAGE;
};

const validateShiftPayload = async (input: {
  organizationId: string;
  name?: string;
  code?: string;
  startTime: string;
  endTime: string;
  excludeId?: string;
}): Promise<{ status: number; message: string } | null> => {
  if (input.startTime === input.endTime) {
    return { status: 400, message: IDENTICAL_SHIFT_TIMES_MESSAGE };
  }
  const notSelf = input.excludeId ? { id: { not: input.excludeId } } : {};
  if (input.name !== undefined) {
    const duplicateName = await prisma.shiftType.findFirst({
      where: {
        organizationId: input.organizationId,
        nameKey: normalizeNameKey(input.name),
        ...notSelf,
      },
      select: { id: true },
    });
    if (duplicateName) return { status: 409, message: DUPLICATE_SHIFT_NAME_MESSAGE };
  }
  if (input.code !== undefined) {
    const duplicateCode = await prisma.shiftType.findFirst({
      where: {
        organizationId: input.organizationId,
        code: input.code.toUpperCase(),
        ...notSelf,
      },
      select: { id: true },
    });
    if (duplicateCode) return { status: 409, message: DUPLICATE_SHIFT_CODE_MESSAGE };
  }
  const duplicateTiming = await prisma.shiftType.findFirst({
    where: {
      organizationId: input.organizationId,
      startTime: input.startTime,
      endTime: input.endTime,
      ...notSelf,
    },
    select: { id: true },
  });
  if (duplicateTiming) return { status: 409, message: DUPLICATE_SHIFT_TIMINGS_MESSAGE };
  return null;
};

const serializeLeaveType = (row: {
  id: string;
  name: string;
  code: string;
  description: string | null;
  paid: boolean;
  annualAllowance: number;
  minNoticeDays?: number;
  carryForward: boolean;
  maxCarryForward: number | null;
  negativeBalanceAllowed: boolean;
  halfDayAllowed: boolean;
  compOff: boolean;
  compOffValidityDays: number;
  accrualFrequency?: string | null;
  resetIntervalDays?: number | null;
  nextResetIntervalDays?: number | null;
  nextResetSetOn?: Date | null;
  status: string;
  createdAt?: Date;
  updatedAt?: Date;
}) => ({
  id: row.id,
  name: row.name,
  code: row.code,
  description: row.description,
  paid: row.paid,
  annualAllowance: row.annualAllowance,
  minNoticeDays: row.minNoticeDays ?? 0,
  carryForward: row.carryForward,
  maxCarryForward: row.maxCarryForward,
  negativeBalanceAllowed: row.negativeBalanceAllowed,
  halfDayAllowed: row.halfDayAllowed,
  compOff: row.compOff,
  compOffValidityDays: row.compOffValidityDays,
  accrualFrequency: row.accrualFrequency ?? "yearly",
  resetIntervalDays: row.resetIntervalDays ?? null,
  nextResetIntervalDays: row.nextResetIntervalDays ?? null,
  nextResetSetOn: row.nextResetSetOn ? row.nextResetSetOn.toISOString().slice(0, 10) : null,
  status: row.status,
  createdAt: row.createdAt?.toISOString(),
  updatedAt: row.updatedAt?.toISOString(),
});

const serializeShiftType = (row: {
  id: string;
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  workingDays: unknown;
  breakMinutes: number;
  lateMarkRule: unknown;
  overtimeRule: unknown;
  status: string;
  createdAt?: Date;
  updatedAt?: Date;
}) => ({
  id: row.id,
  name: row.name,
  code: row.code,
  startTime: row.startTime,
  endTime: row.endTime,
  workingDays: row.workingDays,
  breakMinutes: row.breakMinutes,
  lateMarkRule: row.lateMarkRule,
  overtimeRule: row.overtimeRule,
  status: row.status,
  createdAt: row.createdAt?.toISOString(),
  updatedAt: row.updatedAt?.toISOString(),
});

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const carryForwardExceedsAllowance = (input: {
  annualAllowance: number;
  carryForward: boolean;
  maxCarryForward: number | null | undefined;
}) =>
  input.carryForward &&
  input.maxCarryForward !== null &&
  input.maxCarryForward !== undefined &&
  input.maxCarryForward > input.annualAllowance;

const COMP_OFF_TYPE_MESSAGES = {
  onlyOne: "Another active leave type already handles comp off. Turn it off there first.",
  hasYearlyBalance:
    "This leave type has already granted yearly balances, so it can't switch to comp off. Create a new leave type for comp off.",
  inUse: "Comp off has been requested against this leave type, so it can't be turned off.",
} as const;

/** Comp-off balance comes only from approved requests, never a yearly grant. */
const compOffAllowance = { annualAllowance: 0, carryForward: false, maxCarryForward: null };

const clearedReset = {
  resetIntervalDays: null,
  nextResetIntervalDays: null,
  nextResetSetOn: null,
};

const organizationToday = async (organizationId: string) => {
  const org = await prisma.organization.findFirst({
    where: { id: organizationId },
    select: { timezone: true },
  });
  return todayInTimeZone(org?.timezone?.trim() || "Asia/Kolkata");
};

const openingCount = (organizationId: string, leaveTypeId: string) =>
  prisma.leaveBalanceLedger.count({
    where: { organizationId, leaveTypeId, entryType: "opening" },
  });

const otherActiveCompOffType = (organizationId: string, excludeId?: string) =>
  prisma.leaveType.findFirst({
    where: {
      organizationId,
      compOff: true,
      status: "active",
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });

router.get("/leave-types", ...readPolicies, async (req: AuthedRequest, res) => {
  const rows = await prisma.leaveType.findMany({
    where: { organizationId: req.organizationId },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map(serializeLeaveType) });
});

router.post("/leave-types", ...leaveAdmin, async (req: AuthedRequest, res) => {
  const parsed = leaveTypeSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  if (
    carryForwardExceedsAllowance({
      annualAllowance: parsed.data.annualAllowance,
      carryForward: parsed.data.carryForward,
      maxCarryForward: parsed.data.maxCarryForward,
    })
  ) {
    res.status(400).json({ success: false, message: LEAVE_MESSAGES.carryForwardExceedsAllowance });
    return;
  }
  const compOff = parsed.data.compOff ?? false;
  if (
    compOff &&
    (parsed.data.status ?? "active") === "active" &&
    (await otherActiveCompOffType(req.organizationId!))
  ) {
    res.status(409).json({ success: false, message: COMP_OFF_TYPE_MESSAGES.onlyOne });
    return;
  }
  const nameKey = normalizeNameKey(parsed.data.name);
  const plannedReset = compOff
    ? clearedReset
    : planLeaveReset({
        hasOpening: false,
        current: null,
        pending: null,
        requested: parsed.data.resetIntervalDays ?? null,
        today: await organizationToday(req.organizationId!),
        setOn: null,
      });
  const row = await prisma.leaveType.create({
    data: {
      organizationId: req.organizationId!,
      name: parsed.data.name,
      nameKey,
      code: parsed.data.code.toUpperCase(),
      description: parsed.data.description ?? null,
      paid: parsed.data.paid,
      annualAllowance: parsed.data.annualAllowance,
      minNoticeDays: parsed.data.minNoticeDays ?? 0,
      carryForward: parsed.data.carryForward,
      maxCarryForward: parsed.data.maxCarryForward ?? null,
      negativeBalanceAllowed: parsed.data.negativeBalanceAllowed ?? false,
      halfDayAllowed: parsed.data.halfDayAllowed ?? true,
      compOff,
      compOffValidityDays: parsed.data.compOffValidityDays ?? 90,
      accrualFrequency: compOff ? null : (parsed.data.accrualFrequency ?? "yearly"),
      resetIntervalDays: plannedReset.resetIntervalDays,
      nextResetIntervalDays: plannedReset.nextResetIntervalDays,
      nextResetSetOn: plannedReset.nextResetSetOn ? toDate(plannedReset.nextResetSetOn) : null,
      status: parsed.data.status ?? "active",
      ...(compOff ? compOffAllowance : {}),
    },
  });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "CREATE",
    entityType: "leave_type",
    entityId: row.id,
    feature: "policies",
    description: `Created leave type ${row.name}.`,
  });
  res.status(201).json({ success: true, data: serializeLeaveType(row) });
});

router.patch("/leave-types/:id", ...leaveAdmin, async (req: AuthedRequest, res) => {
  const parsed = leaveTypeSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const existing = await prisma.leaveType.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId },
    include: {
      _count: {
        select: {
          leaveRequests: true,
          balanceLedgerRows: true,
          compOffRequests: true,
          compOffCredits: true,
        },
      },
    },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Leave type not found." });
    return;
  }
  const nextCompOff = parsed.data.compOff ?? existing.compOff;
  const nextStatus = parsed.data.status ?? existing.status;
  if (
    nextCompOff &&
    nextStatus === "active" &&
    (await otherActiveCompOffType(req.organizationId!, existing.id))
  ) {
    res.status(409).json({ success: false, message: COMP_OFF_TYPE_MESSAGES.onlyOne });
    return;
  }
  if (nextCompOff && !existing.compOff) {
    const yearlyRows = await prisma.leaveBalanceLedger.count({
      where: {
        organizationId: req.organizationId!,
        leaveTypeId: existing.id,
        entryType: { in: ["opening", "carry_forward"] },
      },
    });
    if (yearlyRows > 0) {
      res.status(409).json({ success: false, message: COMP_OFF_TYPE_MESSAGES.hasYearlyBalance });
      return;
    }
  }
  if (
    !nextCompOff &&
    existing.compOff &&
    existing._count.compOffRequests + existing._count.compOffCredits > 0
  ) {
    res.status(409).json({ success: false, message: COMP_OFF_TYPE_MESSAGES.inUse });
    return;
  }
  const nextAnnualAllowance = parsed.data.annualAllowance ?? existing.annualAllowance;
  const nextCarryForward = parsed.data.carryForward ?? existing.carryForward;
  const nextMaxCarryForward =
    parsed.data.maxCarryForward !== undefined
      ? parsed.data.maxCarryForward
      : existing.maxCarryForward;
  if (
    carryForwardExceedsAllowance({
      annualAllowance: nextAnnualAllowance,
      carryForward: nextCarryForward,
      maxCarryForward: nextMaxCarryForward,
    })
  ) {
    res.status(400).json({ success: false, message: LEAVE_MESSAGES.carryForwardExceedsAllowance });
    return;
  }
  const isReferenced = existing._count.leaveRequests > 0 || existing._count.balanceLedgerRows > 0;
  const data: Prisma.LeaveTypeUpdateInput = {};
  if (parsed.data.name) {
    data.name = parsed.data.name;
    data.nameKey = normalizeNameKey(parsed.data.name);
  }
  if (parsed.data.code) data.code = parsed.data.code.toUpperCase();
  if (parsed.data.description !== undefined) data.description = parsed.data.description;
  if (parsed.data.paid !== undefined && parsed.data.paid !== existing.paid) {
    if (isReferenced) {
      res.status(409).json({
        success: false,
        message:
          "Cannot change 'paid' on a leave type referenced by requests or ledger rows. Deactivate and create a new type instead.",
      });
      return;
    }
    data.paid = parsed.data.paid;
  }
  if (parsed.data.annualAllowance !== undefined) data.annualAllowance = parsed.data.annualAllowance;
  if (parsed.data.minNoticeDays !== undefined) data.minNoticeDays = parsed.data.minNoticeDays ?? 0;
  if (parsed.data.carryForward !== undefined) data.carryForward = parsed.data.carryForward;
  if (parsed.data.maxCarryForward !== undefined) data.maxCarryForward = parsed.data.maxCarryForward;
  if (parsed.data.negativeBalanceAllowed !== undefined) {
    data.negativeBalanceAllowed = parsed.data.negativeBalanceAllowed;
  }
  if (parsed.data.halfDayAllowed !== undefined) data.halfDayAllowed = parsed.data.halfDayAllowed;
  if (parsed.data.status) data.status = parsed.data.status;
  if (parsed.data.accrualFrequency !== undefined) {
    data.accrualFrequency = nextCompOff ? null : parsed.data.accrualFrequency;
  } else if (nextCompOff) {
    data.accrualFrequency = null;
  }
  if (parsed.data.compOff !== undefined) data.compOff = parsed.data.compOff;
  if (parsed.data.compOffValidityDays !== undefined) {
    data.compOffValidityDays = parsed.data.compOffValidityDays;
  }
  if (nextCompOff) {
    Object.assign(data, compOffAllowance, clearedReset);
  } else if (parsed.data.resetIntervalDays !== undefined) {
    const openings = await openingCount(req.organizationId!, existing.id);
    const plannedReset = planLeaveReset({
      hasOpening: openings > 0,
      current: existing.resetIntervalDays,
      pending: existing.nextResetIntervalDays,
      requested: parsed.data.resetIntervalDays,
      today: await organizationToday(req.organizationId!),
      setOn: existing.nextResetSetOn ? existing.nextResetSetOn.toISOString().slice(0, 10) : null,
    });
    data.resetIntervalDays = plannedReset.resetIntervalDays;
    data.nextResetIntervalDays = plannedReset.nextResetIntervalDays;
    data.nextResetSetOn = plannedReset.nextResetSetOn ? toDate(plannedReset.nextResetSetOn) : null;
  }

  const row = await prisma.leaveType.update({ where: { id: existing.id }, data });
  const diff = snapshotDiff(serializeLeaveType(existing), serializeLeaveType(row));
  if (diff.changedFields.length) {
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "leave_type",
      entityId: row.id,
      feature: "policies",
      description: `Updated leave type ${row.name}.`,
      ...diff,
    });
  }
  res.json({ success: true, data: serializeLeaveType(row) });
});

router.delete("/leave-types/:id", ...leaveAdmin, async (req: AuthedRequest, res) => {
  const existing = await prisma.leaveType.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId },
    include: {
      _count: {
        select: {
          leaveRequests: true,
          balanceLedgerRows: true,
          compOffRequests: true,
          compOffCredits: true,
        },
      },
    },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Leave type not found." });
    return;
  }
  const isReferenced =
    existing._count.leaveRequests > 0 ||
    existing._count.balanceLedgerRows > 0 ||
    existing._count.compOffRequests > 0 ||
    existing._count.compOffCredits > 0;
  if (isReferenced) {
    if (existing.status === "inactive") {
      res.json({ success: true, message: "Leave type is already inactive." });
      return;
    }
    const row = await prisma.leaveType.update({
      where: { id: existing.id },
      data: { status: "inactive" },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "DISABLE",
      entityType: "leave_type",
      entityId: existing.id,
      feature: "policies",
      description: `Deactivated leave type ${existing.name} (referenced — cannot hard-delete).`,
    });
    res.json({
      success: true,
      message: "Leave type deactivated (referenced by existing records — cannot hard-delete).",
      data: serializeLeaveType(row),
    });
    return;
  }
  await prisma.leaveType.delete({ where: { id: existing.id } });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "DELETE",
    entityType: "leave_type",
    entityId: existing.id,
    feature: "policies",
    description: `Deleted leave type ${existing.name}.`,
  });
  res.json({ success: true, message: "Leave type deleted." });
});

router.get("/shift-types", ...readPolicies, async (req: AuthedRequest, res) => {
  const rows = await prisma.shiftType.findMany({
    where: { organizationId: req.organizationId },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map(serializeShiftType) });
});

/** The shift each employee type starts on when someone's type is changed. */
router.get("/employee-type-shifts", ...readPolicies, async (req: AuthedRequest, res) => {
  const rows = await prisma.employeeType.findMany({
    where: {
      organizationId: req.organizationId!,
      NOT: { name: { in: ["User", "user", "Employee", "employee"] } },
    },
    select: { id: true, name: true, defaultShiftTypeId: true },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows });
});

router.put("/employee-type-shifts/:id", ...shiftAdmin, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const parsed = z
    .object({ shiftTypeId: z.string().min(1).max(64).nullable() })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Select a shift." });
    return;
  }
  const type = await prisma.employeeType.findFirst({
    where: { id: paramId(req.params.id), organizationId },
    select: { id: true, name: true },
  });
  if (!type) {
    res.status(404).json({ success: false, message: "Employee type not found." });
    return;
  }
  const { shiftTypeId } = parsed.data;
  const shift = shiftTypeId
    ? await prisma.shiftType.findFirst({
        where: { id: shiftTypeId, organizationId, status: "active" },
        select: { name: true },
      })
    : null;
  if (shiftTypeId && !shift) {
    res.status(400).json({ success: false, message: "Select an active shift." });
    return;
  }
  await prisma.employeeType.update({
    where: { id: type.id },
    data: { defaultShiftTypeId: shiftTypeId },
  });
  await writeAuditLog(prisma, {
    organizationId,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "employee_type",
    entityId: type.id,
    feature: "policies",
    description: shift
      ? `Set ${shift.name} as the shift for ${type.name}.`
      : `Removed the shift for ${type.name}.`,
  });
  res.json({ success: true, message: `Shift for ${type.name} saved.` });
});

router.post("/shift-types", ...shiftAdmin, async (req: AuthedRequest, res) => {
  const parsed = shiftSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const validationError = await validateShiftPayload({
    organizationId: req.organizationId!,
    name: parsed.data.name,
    code: parsed.data.code,
    startTime: parsed.data.startTime,
    endTime: parsed.data.endTime,
  });
  if (validationError) {
    res.status(validationError.status).json({ success: false, message: validationError.message });
    return;
  }
  let row;
  try {
    row = await prisma.shiftType.create({
      data: {
        organizationId: req.organizationId!,
        name: parsed.data.name,
        nameKey: normalizeNameKey(parsed.data.name),
        code: parsed.data.code.toUpperCase(),
        startTime: parsed.data.startTime,
        endTime: parsed.data.endTime,
        workingDays: parsed.data.workingDays as unknown as Prisma.InputJsonValue,
        breakMinutes: parsed.data.breakMinutes,
        lateMarkRule: parsed.data.lateMarkRule
          ? (parsed.data.lateMarkRule as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        overtimeRule: parsed.data.overtimeRule
          ? (parsed.data.overtimeRule as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        status: parsed.data.status ?? "active",
      },
    });
  } catch (error) {
    const conflictMessage = shiftUniqueConstraintMessage(error);
    if (conflictMessage) {
      res.status(409).json({ success: false, message: conflictMessage });
      return;
    }
    throw error;
  }
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "CREATE",
    entityType: "shift_type",
    entityId: row.id,
    feature: "policies",
    description: `Created shift type ${row.name}.`,
  });
  res.status(201).json({ success: true, data: serializeShiftType(row) });
});

router.patch("/shift-types/:id", ...shiftAdmin, async (req: AuthedRequest, res) => {
  const parsed = shiftSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const existing = await prisma.shiftType.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Shift type not found." });
    return;
  }
  const validationError = await validateShiftPayload({
    organizationId: req.organizationId!,
    name: parsed.data.name,
    code: parsed.data.code,
    startTime: parsed.data.startTime ?? existing.startTime,
    endTime: parsed.data.endTime ?? existing.endTime,
    excludeId: existing.id,
  });
  if (validationError) {
    res.status(validationError.status).json({ success: false, message: validationError.message });
    return;
  }
  const data: Prisma.ShiftTypeUpdateInput = {};
  if (parsed.data.name) {
    data.name = parsed.data.name;
    data.nameKey = normalizeNameKey(parsed.data.name);
  }
  if (parsed.data.code) data.code = parsed.data.code.toUpperCase();
  if (parsed.data.startTime) data.startTime = parsed.data.startTime;
  if (parsed.data.endTime) data.endTime = parsed.data.endTime;
  if (parsed.data.workingDays) {
    data.workingDays = parsed.data.workingDays as unknown as Prisma.InputJsonValue;
  }
  if (parsed.data.breakMinutes !== undefined) data.breakMinutes = parsed.data.breakMinutes;
  if (parsed.data.lateMarkRule !== undefined) {
    data.lateMarkRule = parsed.data.lateMarkRule
      ? (parsed.data.lateMarkRule as unknown as Prisma.InputJsonValue)
      : Prisma.JsonNull;
  }
  if (parsed.data.overtimeRule !== undefined) {
    data.overtimeRule = parsed.data.overtimeRule
      ? (parsed.data.overtimeRule as unknown as Prisma.InputJsonValue)
      : Prisma.JsonNull;
  }
  if (parsed.data.status) data.status = parsed.data.status;
  let row;
  try {
    row = await prisma.shiftType.update({ where: { id: existing.id }, data });
  } catch (error) {
    const conflictMessage = shiftUniqueConstraintMessage(error);
    if (conflictMessage) {
      res.status(409).json({ success: false, message: conflictMessage });
      return;
    }
    throw error;
  }
  const diff = snapshotDiff(serializeShiftType(existing), serializeShiftType(row));
  if (diff.changedFields.length) {
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "UPDATE",
      entityType: "shift_type",
      entityId: row.id,
      feature: "policies",
      description: `Updated shift type ${row.name}.`,
      ...diff,
    });
  }
  res.json({ success: true, data: serializeShiftType(row) });
});

router.delete("/shift-types/:id", ...shiftAdmin, async (req: AuthedRequest, res) => {
  const existing = await prisma.shiftType.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId },
    include: { _count: { select: { attendanceRecords: true } } },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Shift type not found." });
    return;
  }
  if (existing._count.attendanceRecords > 0) {
    if (existing.status === "inactive") {
      res.json({ success: true, message: "Shift type is already inactive." });
      return;
    }
    const row = await prisma.shiftType.update({
      where: { id: existing.id },
      data: { status: "inactive" },
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action: "DISABLE",
      entityType: "shift_type",
      entityId: existing.id,
      feature: "policies",
      description: `Deactivated shift type ${existing.name} (referenced by attendance records).`,
    });
    res.json({
      success: true,
      message: "Shift type deactivated (in use — cannot hard-delete).",
      data: serializeShiftType(row),
    });
    return;
  }
  await prisma.shiftType.delete({ where: { id: existing.id } });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "DELETE",
    entityType: "shift_type",
    entityId: existing.id,
    feature: "policies",
    description: `Deleted shift type ${existing.name}.`,
  });
  res.json({ success: true, message: "Shift type deleted." });
});

export default router;
