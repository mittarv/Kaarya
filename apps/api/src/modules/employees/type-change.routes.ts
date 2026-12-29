import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { isValidIsoDate } from "../../lib/date-only.js";
import { ensureMemberAccessible } from "../../lib/employee-access.js";
import { HttpError } from "../../lib/http.js";
import { prisma } from "../../lib/prisma.js";
import { requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import {
  ChangeBlockedError,
  loadChangeReview,
  saveChange,
  type Snapshot,
} from "./type-change.service.js";

const id = z.string().trim().min(1).max(64);

// Strict: anything else, such as an employee ID or a salary, is refused and not ignored.
const reviewSchema = z.strictObject({
  effectiveOn: z.string("Choose a start date.").refine(isValidIsoDate, "Choose a start date."),
  employmentType: z
    .string("Choose the new employee type.")
    .trim()
    .min(1, "Choose the new employee type.")
    .max(191),
  designationId: id.nullable().default(null),
  leaveTreatment: z.enum(["carry", "reset"], "Choose what happens to their leave."),
  leaveTargets: z
    .array(z.strictObject({ leaveTypeId: id, toLeaveTypeId: id.nullable() }))
    .max(100)
    .default([]),
});

const saveSchema = reviewSchema.extend({
  reason: z.string("Enter a reason.").trim().min(1, "Enter a reason.").max(500),
});

const router = Router();
const canChange = requirePermission("people.change_type");

const invalid = (res: Response, error: z.ZodError) =>
  res.status(400).json({ success: false, message: error.issues[0]?.message ?? "Invalid." });

const fail = (res: Response, error: unknown) => {
  if (!(error instanceof HttpError)) throw error;
  res.status(error.status).json({
    success: false,
    message: error.message,
    ...(error instanceof ChangeBlockedError ? { data: { blockers: error.blockers } } : {}),
  });
};

/** `:id` is the user id, as on the other employee routes. */
const accessibleMember = async (req: AuthedRequest, res: Response, changing = true) => {
  const member = await prisma.membership.findFirst({
    where: { organizationId: req.organizationId!, userId: String(req.params.id) },
    select: {
      id: true,
      userId: true,
      departmentId: true,
      reportsToMembershipId: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Person not found." });
    return null;
  }
  if (changing && member.userId === req.user!.id) {
    res.status(403).json({ success: false, message: "You cannot change your own employee type." });
    return null;
  }
  return (await ensureMemberAccessible(req, res, member, "people.change_type")) ? member : null;
};

router.post("/:id/type-change/review", canChange, async (req: AuthedRequest, res) => {
  const parsed = reviewSchema.safeParse(req.body);
  if (!parsed.success) {
    invalid(res, parsed.error);
    return;
  }
  const member = await accessibleMember(req, res);
  if (!member) return;
  try {
    const data = await loadChangeReview({
      ...parsed.data,
      organizationId: req.organizationId!,
      membershipId: member.id,
    });
    res.json({ success: true, data });
  } catch (error) {
    fail(res, error);
  }
});

router.post("/:id/type-change", canChange, async (req: AuthedRequest, res) => {
  const parsed = saveSchema.safeParse(req.body);
  if (!parsed.success) {
    invalid(res, parsed.error);
    return;
  }
  const member = await accessibleMember(req, res);
  if (!member) return;
  try {
    const saved = await saveChange({
      ...parsed.data,
      organizationId: req.organizationId!,
      membershipId: member.id,
      actor: { userId: req.user!.id, name: actorDisplayName(req.user!) ?? null },
    });
    res.status(201).json({
      success: true,
      message: saved.scheduled
        ? `${saved.personName} will become ${parsed.data.employmentType} on that date.`
        : `${saved.personName} is now ${parsed.data.employmentType}.`,
      data: { id: saved.changeId, scheduled: saved.scheduled },
    });
  } catch (error) {
    fail(res, error);
  }
});

/** Every change of this person, newest first. Scheduled and cancelled ones have no snapshots. */
router.get("/:id/type-changes", canChange, async (req: AuthedRequest, res) => {
  const member = await accessibleMember(req, res, false);
  if (!member) return;
  const rows = await prisma.employmentChange.findMany({
    where: { organizationId: req.organizationId!, membershipId: member.id },
    orderBy: [{ effectiveOn: "desc" }, { createdAt: "desc" }],
  });
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(rows.map((row) => row.createdByUserId))] } },
    select: { id: true, firstName: true, lastName: true, email: true },
  });
  const names = new Map(users.map((user) => [user.id, actorDisplayName(user) ?? user.email]));
  res.json({
    success: true,
    /** Nobody changes their own type, so the page hides the button. */
    own: member.userId === req.user!.id,
    data: rows.map((row) => ({
      id: row.id,
      effectiveOn: row.effectiveOn.toISOString().slice(0, 10),
      status: row.status,
      from: (row.before as Snapshot | null)?.type ?? null,
      to: row.employmentType,
      leaveTreatment: row.leaveTreatment,
      reason: row.reason,
      failure: row.failure,
      changedBy: names.get(row.createdByUserId) ?? null,
    })),
  });
});

/** Cancels a change that is still waiting for its date. */
router.post("/:id/type-changes/:changeId/cancel", canChange, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const member = await accessibleMember(req, res);
  if (!member) return;
  const row = await prisma.employmentChange.findFirst({
    where: { id: String(req.params.changeId), organizationId, membershipId: member.id },
    select: { id: true, employmentType: true },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Scheduled change not found." });
    return;
  }
  const name = actorDisplayName(member.user) ?? member.user.email;
  const cancelled = await prisma.$transaction(async (tx) => {
    const { count } = await tx.employmentChange.updateMany({
      where: { id: row.id, status: "scheduled" },
      data: { status: "cancelled", pendingKey: null },
    });
    if (!count) return false;
    await writeAuditLog(tx, {
      organizationId,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!) ?? null,
      action: "CANCEL",
      entityType: "membership",
      entityId: member.id,
      module: "operations",
      feature: "employee_records",
      description: `Cancelled the change of ${name} to ${row.employmentType}.`,
    });
    return true;
  });
  if (!cancelled) {
    res.status(409).json({ success: false, message: "This change is no longer scheduled." });
    return;
  }
  res.json({ success: true, message: `The change of ${name} is cancelled.` });
});

export default router;
