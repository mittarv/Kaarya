import { Router } from "express";
import { z } from "zod";
import { normalizeNameKey } from "../../lib/names.js";
import { prisma } from "../../lib/prisma.js";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";

const router = Router();
const readPolicies = [requireAuth, requirePermission("leave.view")] as const;
const admin = [requireAuth, requirePermission("leave.edit")] as const;

const optionalText = z.string().trim().max(500).optional().nullable();
const statusSchema = z.enum(["active", "inactive"]);

const leaveTypeSchema = z.object({
  name: z.string().trim().min(1).max(191),
  code: z.string().trim().min(1).max(32),
  description: optionalText,
  paid: z.boolean(),
  annualAllowance: z.number().int().min(0).max(366),
  carryForward: z.boolean(),
  maxCarryForward: z.number().int().min(0).max(366).optional().nullable(),
  status: statusSchema.optional(),
});

const shiftSchema = z.object({
  name: z.string().trim().min(1).max(191),
  code: z.string().trim().min(1).max(32),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  endTime: z.string().regex(/^\d{2}:\d{2}$/),
  workingDays: z.array(z.number().int().min(0).max(6)).min(1),
  breakMinutes: z.number().int().min(0).max(480),
  status: statusSchema.optional(),
});

const serializeLeaveType = (row: {
  id: string;
  name: string;
  code: string;
  description: string | null;
  paid: boolean;
  annualAllowance: number;
  carryForward: boolean;
  maxCarryForward: number | null;
  status: string;
}) => ({
  id: row.id,
  name: row.name,
  code: row.code,
  description: row.description,
  paid: row.paid,
  annualAllowance: row.annualAllowance,
  carryForward: row.carryForward,
  maxCarryForward: row.maxCarryForward,
  status: row.status,
});

const paramId = (value: string | string[] | undefined) => String(value ?? "");

router.get("/leave-types", ...readPolicies, async (req: AuthedRequest, res) => {
  const rows = await prisma.leaveType.findMany({
    where: { organizationId: req.organizationId },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map(serializeLeaveType) });
});

router.post("/leave-types", ...admin, async (req: AuthedRequest, res) => {
  const parsed = leaveTypeSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const nameKey = normalizeNameKey(parsed.data.name);
  const row = await prisma.leaveType.create({
    data: {
      organizationId: req.organizationId!,
      name: parsed.data.name,
      nameKey,
      code: parsed.data.code.toUpperCase(),
      description: parsed.data.description ?? null,
      paid: parsed.data.paid,
      annualAllowance: parsed.data.annualAllowance,
      carryForward: parsed.data.carryForward,
      maxCarryForward: parsed.data.maxCarryForward ?? null,
      status: parsed.data.status ?? "active",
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

router.patch("/leave-types/:id", ...admin, async (req: AuthedRequest, res) => {
  const parsed = leaveTypeSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const existing = await prisma.leaveType.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Leave type not found." });
    return;
  }
  const row = await prisma.leaveType.update({
    where: { id: existing.id },
    data: {
      ...(parsed.data.name
        ? { name: parsed.data.name, nameKey: normalizeNameKey(parsed.data.name) }
        : {}),
      ...(parsed.data.code ? { code: parsed.data.code.toUpperCase() } : {}),
      ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
      ...(parsed.data.paid !== undefined ? { paid: parsed.data.paid } : {}),
      ...(parsed.data.annualAllowance !== undefined
        ? { annualAllowance: parsed.data.annualAllowance }
        : {}),
      ...(parsed.data.carryForward !== undefined ? { carryForward: parsed.data.carryForward } : {}),
      ...(parsed.data.maxCarryForward !== undefined
        ? { maxCarryForward: parsed.data.maxCarryForward }
        : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
    },
  });
  const diff = snapshotDiff(existing, row);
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

router.delete("/leave-types/:id", ...admin, async (req: AuthedRequest, res) => {
  const existing = await prisma.leaveType.findFirst({
    where: { id: paramId(req.params.id), organizationId: req.organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Leave type not found." });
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
  res.json({ success: true, data: rows });
});

router.post("/shift-types", ...admin, async (req: AuthedRequest, res) => {
  const parsed = shiftSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const row = await prisma.shiftType.create({
    data: {
      organizationId: req.organizationId!,
      name: parsed.data.name,
      nameKey: normalizeNameKey(parsed.data.name),
      code: parsed.data.code.toUpperCase(),
      startTime: parsed.data.startTime,
      endTime: parsed.data.endTime,
      workingDays: parsed.data.workingDays,
      breakMinutes: parsed.data.breakMinutes,
      status: parsed.data.status ?? "active",
    },
  });
  res.status(201).json({ success: true, data: row });
});

router.patch("/shift-types/:id", ...admin, async (req: AuthedRequest, res) => {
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
  const row = await prisma.shiftType.update({
    where: { id: existing.id },
    data: {
      ...(parsed.data.name
        ? { name: parsed.data.name, nameKey: normalizeNameKey(parsed.data.name) }
        : {}),
      ...(parsed.data.code ? { code: parsed.data.code.toUpperCase() } : {}),
      ...(parsed.data.startTime ? { startTime: parsed.data.startTime } : {}),
      ...(parsed.data.endTime ? { endTime: parsed.data.endTime } : {}),
      ...(parsed.data.workingDays ? { workingDays: parsed.data.workingDays } : {}),
      ...(parsed.data.breakMinutes !== undefined ? { breakMinutes: parsed.data.breakMinutes } : {}),
      ...(parsed.data.status ? { status: parsed.data.status } : {}),
    },
  });
  res.json({ success: true, data: row });
});

export default router;
