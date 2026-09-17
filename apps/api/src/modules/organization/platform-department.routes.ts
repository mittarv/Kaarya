import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { countDepartmentDependencies } from "../../lib/org-dependencies.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { requireAuth, requireSuperadmin, type AuthedRequest } from "../../middleware/auth.js";
import { DEPARTMENT_MESSAGES, validateDepartment } from "./department.validation.js";
import { departmentSnapshot, serializeDepartment } from "./serialize-department.js";

/**
 * Platform (instance) superadmin CRUD for entity departments.
 * Entity admins only read departments via /api/org/departments.
 */
const router = Router({ mergeParams: true });

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const guards = [requireAuth, requireSuperadmin] as const;

const orgId = (req: AuthedRequest) => String(req.params.organizationId ?? "");

const departmentInclude = {
  head: {
    select: {
      id: true,
      employmentStatus: true,
      designation: { select: { name: true } },
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
  toolAccess: true,
} as const;

const notFound = (res: Response) => {
  res
    .status(404)
    .json({ success: false, message: DEPARTMENT_MESSAGES.notFound, code: "not_found" });
};

const assertOrg = async (organizationId: string) =>
  prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } });

const dependencyMessage = (dependencies: { employees: number; jobRoles: number }) => {
  const parts: string[] = [];
  if (dependencies.employees > 0) {
    parts.push(`${dependencies.employees} ${dependencies.employees === 1 ? "person" : "people"}`);
  }
  if (dependencies.jobRoles > 0) {
    parts.push(`${dependencies.jobRoles} job title${dependencies.jobRoles === 1 ? "" : "s"}`);
  }
  return parts.length
    ? `This department is linked to ${parts.join(" and ")}. Reassign or remove those links before deleting.`
    : DEPARTMENT_MESSAGES.dependency;
};

router.get(
  "/",
  ...guards,
  runAsync(async (req, res) => {
    const organizationId = orgId(req);
    if (!(await assertOrg(organizationId))) {
      notFound(res);
      return;
    }
    const rows = await prisma.department.findMany({
      where: { organizationId },
      include: departmentInclude,
      orderBy: { name: "asc" },
    });
    res.json({ success: true, data: rows.map((row) => serializeDepartment(row)) });
  }),
);

router.post(
  "/",
  ...guards,
  runAsync(async (req, res) => {
    const organizationId = orgId(req);
    if (!(await assertOrg(organizationId))) {
      notFound(res);
      return;
    }

    const parsed = validateDepartment({
      name: req.body?.name,
      status: req.body?.status ?? "active",
      tools: [],
    });
    if (!parsed.values) {
      res.status(400).json({
        success: false,
        message: DEPARTMENT_MESSAGES.fieldsInvalid,
        fields: parsed.fields,
        code: "validation_error",
      });
      return;
    }

    const taken = await prisma.department.findFirst({
      where: { organizationId, nameKey: parsed.values.nameKey },
      select: { id: true },
    });
    if (taken) {
      res.status(409).json({
        success: false,
        message: DEPARTMENT_MESSAGES.duplicate,
        fields: { name: DEPARTMENT_MESSAGES.duplicate },
        code: "duplicate",
      });
      return;
    }

    const row = await prisma.$transaction(async (tx) => {
      const created = await tx.department.create({
        data: {
          organizationId,
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          status: parsed.values!.status,
          createdByUserId: req.user!.id,
          updatedByUserId: req.user!.id,
        },
        include: departmentInclude,
      });
      await writeAuditLog(tx, {
        organizationId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "DEPARTMENT_CREATED",
        entityType: "department",
        entityId: created.id,
        ...snapshotDiff({}, departmentSnapshot(serializeDepartment(created))),
      });
      return created;
    });

    res.status(201).json({
      success: true,
      message: "Department created.",
      data: serializeDepartment(row),
    });
  }),
);

router.patch(
  "/:departmentId",
  ...guards,
  runAsync(async (req, res) => {
    const organizationId = orgId(req);
    const departmentId = String(req.params.departmentId ?? "");
    const existing = await prisma.department.findFirst({
      where: { id: departmentId, organizationId },
      include: departmentInclude,
    });
    if (!existing) {
      notFound(res);
      return;
    }

    const parsed = validateDepartment({
      name: req.body?.name ?? existing.name,
      status: req.body?.status ?? existing.status,
      headEmployeeId: req.body?.headEmployeeId ?? existing.headMembershipId,
      tools: req.body?.tools,
    });
    if (!parsed.values) {
      res.status(400).json({
        success: false,
        message: DEPARTMENT_MESSAGES.fieldsInvalid,
        fields: parsed.fields,
        code: "validation_error",
      });
      return;
    }

    if (parsed.values.nameKey !== existing.nameKey) {
      const taken = await prisma.department.findFirst({
        where: {
          organizationId,
          nameKey: parsed.values.nameKey,
          id: { not: existing.id },
        },
        select: { id: true },
      });
      if (taken) {
        res.status(409).json({
          success: false,
          message: DEPARTMENT_MESSAGES.duplicate,
          fields: { name: DEPARTMENT_MESSAGES.duplicate },
          code: "duplicate",
        });
        return;
      }
    }

    const before = departmentSnapshot(serializeDepartment(existing));
    const row = await prisma.$transaction(async (tx) => {
      const updated = await tx.department.update({
        where: { id: existing.id },
        data: {
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          status: parsed.values!.status,
          updatedByUserId: req.user!.id,
        },
        include: departmentInclude,
      });
      await writeAuditLog(tx, {
        organizationId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "DEPARTMENT_UPDATED",
        entityType: "department",
        entityId: updated.id,
        ...snapshotDiff(before, departmentSnapshot(serializeDepartment(updated))),
      });
      return updated;
    });

    res.json({
      success: true,
      message: "Department updated.",
      data: serializeDepartment(row),
    });
  }),
);

router.delete(
  "/:departmentId",
  ...guards,
  runAsync(async (req, res) => {
    const organizationId = orgId(req);
    const departmentId = String(req.params.departmentId ?? "");
    const existing = await prisma.department.findFirst({
      where: { id: departmentId, organizationId },
      include: departmentInclude,
    });
    if (!existing) {
      notFound(res);
      return;
    }

    const dependencies = await countDepartmentDependencies(prisma, organizationId, existing.id);
    if (dependencies.total > 0) {
      res.status(409).json({
        success: false,
        code: "department_in_use",
        message: dependencyMessage(dependencies),
        dependencies,
      });
      return;
    }

    try {
      await prisma.$transaction(async (tx) => {
        await tx.department.delete({ where: { id: existing.id } });
        await writeAuditLog(tx, {
          organizationId,
          actorUserId: req.user!.id,
          actorName: actorDisplayName(req.user),
          action: "DEPARTMENT_REMOVED",
          entityType: "department",
          entityId: existing.id,
          ...snapshotDiff(departmentSnapshot(serializeDepartment(existing)), {}),
        });
      });
      res.json({ success: true, message: "Department removed." });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        const fallback = await countDepartmentDependencies(prisma, organizationId, existing.id);
        res.status(409).json({
          success: false,
          code: "department_in_use",
          message: dependencyMessage(fallback),
          dependencies: fallback,
        });
        return;
      }
      throw error;
    }
  }),
);

export default router;
