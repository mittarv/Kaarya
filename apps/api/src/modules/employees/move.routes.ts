import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { isValidIsoDate, todayInTimeZone } from "../../lib/date-only.js";
import { activeEmploymentFilter } from "../../lib/employee-offboard.js";
import { ensureMemberAccessible, loadDirectoryViewer } from "../../lib/employee-access.js";
import { HttpError } from "../../lib/http.js";
import { canEnterEntityAsSuperadmin } from "../../lib/instance-panels.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { type Prisma, prisma } from "../../lib/prisma.js";
import { eligibleReportingManagerIds } from "../../lib/reporting-managers.js";
import { requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { moduleEnabled } from "../../middleware/module-enabled.js";
import { permissionsForRole } from "./provision.js";
import { loadMoveCheck, MoveBlockedError, moveEmployee, scheduleMove } from "./move.service.js";

const isoDate = z.string().refine(isValidIsoDate, "Enter a valid date.");
const id = z.string().trim().min(1).max(64);
const optionalId = id.nullish().transform((value) => value ?? null);

const checkSchema = z.object({
  toOrganizationId: z.string("Choose the new entity.").trim().min(1).max(64),
  effectiveOn: isoDate,
});

const moveSchema = checkSchema.extend({
  departmentId: z.string("Select a department.").trim().min(1, "Select a department.").max(64),
  designationId: z.string("Select a job title.").trim().min(1, "Select a job title.").max(64),
  employmentType: z
    .string("Select an employee type.")
    .trim()
    .min(1, "Select an employee type.")
    .max(191),
  reportsToMembershipId: optionalId,
  shiftTypeId: optionalId,
  employeeNumber: z
    .string()
    .trim()
    .max(64)
    .nullish()
    .transform((value) => value || null),
  leave: z
    .array(z.object({ leaveTypeId: id, toLeaveTypeId: id.nullable() }))
    .max(100)
    .default([]),
  leaveMode: z.enum(["carry", "reset"], "Choose what happens to their leave.").default("carry"),
});

const router = Router();
const canMove = requirePermission("people.move");

const invalid = (res: Response, error: z.ZodError) =>
  res.status(400).json({ success: false, message: error.issues[0]?.message ?? "Invalid." });

const fail = (res: Response, error: unknown) => {
  if (!(error instanceof HttpError)) throw error;
  res.status(error.status).json({
    success: false,
    message: error.message,
    ...(error instanceof MoveBlockedError
      ? { data: { canMove: false, blockers: error.blockers } }
      : {}),
  });
};

/** `:id` is the user id, as on the other employee routes. */
const accessibleMember = async (req: AuthedRequest, res: Response) => {
  const member = await prisma.membership.findFirst({
    where: { organizationId: req.organizationId!, userId: String(req.params.id) },
    select: {
      id: true,
      userId: true,
      departmentId: true,
      reportsToMembershipId: true,
      organization: { select: { timezone: true } },
    },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Person not found." });
    return null;
  }
  const access = await ensureMemberAccessible(req, res, member, "people.move");
  if (!access) return null;
  const timeZone = member.organization?.timezone?.trim() || "Asia/Kolkata";
  return { ...member, viewerId: access.viewer.membershipId, timeZone };
};

/**
 * Entities this person may move someone into: every other active one for a superadmin who can open
 * any entity, otherwise those where they also hold the move permission.
 */
const destinationsFor = async (req: AuthedRequest) => {
  const user = req.user!;
  if (user.isPlatformSuperadmin && canEnterEntityAsSuperadmin(user)) {
    return prisma.organization.findMany({
      where: { status: "ACTIVE", NOT: { id: req.organizationId! } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
  }
  const seats = await prisma.membership.findMany({
    where: {
      userId: user.id,
      organizationId: { not: req.organizationId! },
      organization: { status: "ACTIVE" },
      ...activeEmploymentFilter(),
    },
    select: {
      roleSlug: true,
      designationId: true,
      organization: { select: { id: true, name: true } },
    },
    orderBy: { organization: { name: "asc" } },
  });
  const allowed = await Promise.all(
    seats.map(async (seat) =>
      (await permissionsForRole(seat.organization.id, seat)).includes("people.move"),
    ),
  );
  return seats.filter((_, index) => allowed[index]).map((seat) => seat.organization);
};

/** Stops a move into an entity the mover cannot access, whatever the form sent. */
const destinationAllowed = async (req: AuthedRequest, res: Response, toOrganizationId: string) => {
  if ((await destinationsFor(req)).some((entity) => entity.id === toOrganizationId)) return true;
  res.status(403).json({ success: false, message: "You cannot move people to that entity." });
  return false;
};

const moveInclude = {
  user: { select: { id: true, firstName: true, lastName: true, email: true } },
  fromOrganization: { select: { name: true } },
  toOrganization: { select: { name: true } },
  fromMembership: { select: { employeeNumber: true } },
  toMembership: { select: { employeeNumber: true } },
} satisfies Prisma.EmployeeMoveInclude;

const serializeMove = (
  row: Prisma.EmployeeMoveGetPayload<{ include: typeof moveInclude }>,
  organizationId: string,
) => {
  const out = row.fromOrganizationId === organizationId;
  return {
    id: row.id,
    userId: row.user.id,
    name: actorDisplayName(row.user) ?? row.user.email,
    /** Their number in the signed-in entity. */
    employeeNumber: (out ? row.fromMembership : row.toMembership).employeeNumber,
    direction: out ? ("out" as const) : ("in" as const),
    otherEntity: (out ? row.toOrganization : row.fromOrganization).name,
    effectiveOn: row.effectiveOn.toISOString().slice(0, 10),
  };
};

/** Everyone who moved out of or into the signed-in entity, newest first. */
router.get("/moves", canMove, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res.status(403).json({ success: false, message: "You do not have access to this entity." });
    return;
  }
  const scope = await resolvePermissionScope(organizationId, viewer, "people.move");
  const visible = (await directoryScopeFilter(organizationId, scope, viewer)) ?? {};
  const [rows, waiting] = await Promise.all([
    prisma.employeeMove.findMany({
      where: {
        OR: [
          { fromOrganizationId: organizationId, fromMembership: visible },
          { toOrganizationId: organizationId, toMembership: visible },
        ],
      },
      include: moveInclude,
      orderBy: [{ effectiveOn: "desc" }, { createdAt: "desc" }],
    }),
    prisma.scheduledMove.findMany({
      where: { organizationId, status: "scheduled", membership: visible },
      include: {
        toOrganization: { select: { name: true } },
        membership: {
          select: {
            employeeNumber: true,
            user: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        },
      },
      orderBy: { effectiveOn: "asc" },
    }),
  ]);
  res.json({
    success: true,
    data: rows.map((row) => serializeMove(row, organizationId)),
    scheduled: waiting.map((row) => ({
      id: row.id,
      userId: row.membership.user.id,
      name: actorDisplayName(row.membership.user) ?? row.membership.user.email,
      employeeNumber: row.membership.employeeNumber,
      otherEntity: row.toOrganization.name,
      effectiveOn: row.effectiveOn.toISOString().slice(0, 10),
      failure: row.failure,
    })),
  });
});

/** Cancels a move that is still waiting for its first day. */
router.delete("/moves/scheduled/:moveId", canMove, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const row = await prisma.scheduledMove.findFirst({
    where: { id: String(req.params.moveId), organizationId },
    include: {
      toOrganization: { select: { name: true } },
      membership: {
        select: {
          id: true,
          userId: true,
          departmentId: true,
          reportsToMembershipId: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Scheduled move not found." });
    return;
  }
  if (!(await ensureMemberAccessible(req, res, row.membership, "people.move"))) return;
  const name = actorDisplayName(row.membership.user) ?? row.membership.user.email;
  const cancelled = await prisma.$transaction(async (tx) => {
    const { count } = await tx.scheduledMove.updateMany({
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
      entityId: row.membershipId,
      module: "operations",
      feature: "employee_records",
      description: `Cancelled the move of ${name} to ${row.toOrganization.name}.`,
    });
    return true;
  });
  if (!cancelled) {
    res.status(409).json({ success: false, message: "This move is no longer scheduled." });
    return;
  }
  res.json({ success: true, message: `The move of ${name} is cancelled.` });
});

/** Employees of the signed-in entity that this viewer may move. */
const movablePeople = async (req: AuthedRequest) => {
  const organizationId = req.organizationId!;
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) return [];
  const scope = await resolvePermissionScope(organizationId, viewer, "people.move");
  const visible = (await directoryScopeFilter(organizationId, scope, viewer)) ?? {};
  const rows = await prisma.membership.findMany({
    where: { AND: [visible, { organizationId, isEmployed: true, ...activeEmploymentFilter() }] },
    select: {
      employeeNumber: true,
      user: { select: { id: true, firstName: true, lastName: true, email: true } },
    },
    orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
  });
  return rows.map((row) => ({
    userId: row.user.id,
    name: actorDisplayName(row.user) ?? row.user.email,
    employeeNumber: row.employeeNumber,
  }));
};

/**
 * Choices for the move form: the entities open to the mover, and what can be picked inside the chosen
 * one. Names only; nothing else of the other entity is shown.
 */
router.get("/move-options", canMove, async (req: AuthedRequest, res) => {
  const entities = await destinationsFor(req);
  const wanted = typeof req.query.toOrganizationId === "string" ? req.query.toOrganizationId : null;
  if (!wanted) {
    // Nobody can be moved without another entity, so the names are not loaded either.
    const people = entities.length ? await movablePeople(req) : [];
    res.json({ success: true, data: { entities, people, choices: null } });
    return;
  }
  const organizationId = entities.find((entity) => entity.id === wanted)?.id;
  if (!organizationId) {
    res.status(403).json({ success: false, message: "You cannot move people to that entity." });
    return;
  }
  const [
    departments,
    designations,
    employeeTypes,
    shifts,
    leaveTypes,
    managers,
    eligible,
    attendanceOn,
  ] = await Promise.all([
    prisma.department.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.designation.findMany({
      where: { organizationId, isActive: true, deletedAt: null },
      select: { id: true, name: true, departmentId: true },
      orderBy: { name: "asc" },
    }),
    prisma.employeeType.findMany({
      where: { organizationId },
      select: { name: true, defaultShiftType: { select: { name: true, status: true } } },
      orderBy: { name: "asc" },
    }),
    prisma.shiftType.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.leaveType.findMany({
      where: { organizationId, status: "active" },
      select: { id: true, name: true, compOff: true },
      orderBy: { name: "asc" },
    }),
    prisma.membership.findMany({
      where: { organizationId, isEmployed: true, ...activeEmploymentFilter() },
      select: { id: true, user: { select: { firstName: true, lastName: true, email: true } } },
      orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
    }),
    eligibleReportingManagerIds(organizationId),
    moduleEnabled(organizationId, "attendance"),
  ]);
  res.json({
    success: true,
    data: {
      entities,
      people: null,
      choices: {
        departments,
        designations,
        employeeTypes: employeeTypes.map(({ name, defaultShiftType: shift }) => ({
          name,
          shift: shift?.status === "active" ? shift.name : null,
        })),
        shifts,
        /** Attendance is on there, so everyone needs a shift. */
        shiftRequired: attendanceOn,
        leaveTypes,
        managers: managers
          .filter((row) => eligible.has(row.id))
          .map((row) => ({ id: row.id, name: actorDisplayName(row.user) ?? row.user.email })),
      },
    },
  });
});

router.get("/:id/move-check", canMove, async (req: AuthedRequest, res) => {
  const parsed = checkSchema.safeParse(req.query);
  if (!parsed.success) {
    invalid(res, parsed.error);
    return;
  }
  if (!(await destinationAllowed(req, res, parsed.data.toOrganizationId))) return;
  const member = await accessibleMember(req, res);
  if (!member) return;
  try {
    const data = await loadMoveCheck({
      ...parsed.data,
      organizationId: req.organizationId!,
      membershipId: member.id,
    });
    res.json({ success: true, data });
  } catch (error) {
    fail(res, error);
  }
});

/** Whether the person doing the move can go on to set the salary in the new entity. */
const canAssignSalaryIn = async (req: AuthedRequest, organizationId: string) => {
  const own = await prisma.membership.findFirst({
    where: { organizationId, userId: req.user!.id, ...activeEmploymentFilter() },
    select: { roleSlug: true, designationId: true },
  });
  if (!own || !(await moduleEnabled(organizationId, "payroll"))) return false;
  return (await permissionsForRole(organizationId, own)).includes("compensation.assign");
};

router.post("/:id/move", canMove, async (req: AuthedRequest, res) => {
  const parsed = moveSchema.safeParse(req.body);
  if (!parsed.success) {
    invalid(res, parsed.error);
    return;
  }
  if (!(await destinationAllowed(req, res, parsed.data.toOrganizationId))) return;
  const member = await accessibleMember(req, res);
  if (!member) return;
  const input = {
    ...parsed.data,
    organizationId: req.organizationId!,
    membershipId: member.id,
    actor: {
      userId: req.user!.id,
      membershipId: member.viewerId || null,
      name: actorDisplayName(req.user!) ?? null,
    },
  };
  try {
    if (parsed.data.effectiveOn > todayInTimeZone(member.timeZone)) {
      const saved = await scheduleMove(input);
      res.status(201).json({
        success: true,
        message: `${saved.personName} will move to ${saved.toEntity.name} on their first day there.`,
        data: { scheduled: true, personName: saved.personName, toEntity: saved.toEntity },
      });
      return;
    }
    const moved = await moveEmployee(input);
    res.status(201).json({
      success: true,
      message: `${moved.personName} moved to ${moved.toEntity.name}.`,
      data: {
        ...moved,
        canAssignSalary: await canAssignSalaryIn(req, moved.toEntity.id).catch(() => false),
      },
    });
  } catch (error) {
    fail(res, error);
  }
});

export default router;
