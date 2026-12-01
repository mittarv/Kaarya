import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { countDepartmentDependencies } from "../../lib/org-dependencies.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { rejectEntityStructureWrite } from "../../lib/structure-catalog-guard.js";
import { EMPLOYEE_LOCKED_MODULE_IDS, getModuleCatalog } from "../registry.js";
import { DEPARTMENT_MESSAGES, validateDepartment } from "./department.validation.js";
import { departmentSnapshot, serializeDepartment } from "./serialize-department.js";

const departmentRouter = Router();
const departmentRead = [
  requireAuth,
  requireAnyPermission("structure.view", "structure.manage", "attendance.view", "leave.view"),
] as const;
const departmentWrite = [
  requireAuth,
  requirePermission("structure.manage"),
  rejectEntityStructureWrite,
] as const;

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
  _count: {
    select: {
      memberships: {
        where: { employmentStatus: { not: "exited" } },
      },
    },
  },
} as const;

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: DEPARTMENT_MESSAGES.notFound });
};

const loadDepartment = (organizationId: string, departmentId: string) =>
  prisma.department.findFirst({
    where: { id: departmentId, organizationId },
    include: departmentInclude,
  });

const resolveHead = async (
  organizationId: string,
  headEmployeeId: string | null,
  currentHeadId?: string | null,
) => {
  if (!headEmployeeId) {
    return { ok: true as const, id: null };
  }
  const keepCurrent = Boolean(currentHeadId && currentHeadId === headEmployeeId);
  const membership = await prisma.membership.findFirst({
    where: {
      id: headEmployeeId,
      organizationId,
      ...(keepCurrent ? {} : { employmentStatus: { not: "exited" as const } }),
    },
    select: { id: true },
  });
  if (!membership) {
    return { ok: false as const };
  }
  return { ok: true as const, id: membership.id };
};

const nameTaken = async (organizationId: string, nameKey: string, excludeId?: string) => {
  const existing = await prisma.department.findFirst({
    where: {
      organizationId,
      nameKey,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
};

const parseStatusFilter = (raw: unknown): "active" | "inactive" | "all" => {
  if (typeof raw !== "string") {
    return "all";
  }
  const value = raw.trim().toLowerCase();
  if (value === "active" || value === "inactive" || value === "all") {
    return value;
  }
  return "all";
};

departmentRouter.get("/", ...departmentRead, async (req: AuthedRequest, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const status = parseStatusFilter(req.query.status);
  const rows = await prisma.department.findMany({
    where: {
      organizationId: req.organizationId,
      ...(status === "all" ? {} : { status }),
      ...(search
        ? {
            OR: [
              { name: { contains: search } },
              // Optional head: only match departments that have a head assigned.
              {
                headMembershipId: { not: null },
                head: {
                  user: {
                    OR: [
                      { firstName: { contains: search } },
                      { lastName: { contains: search } },
                      { email: { contains: search } },
                    ],
                  },
                },
              },
            ],
          }
        : {}),
    },
    include: departmentInclude,
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map((row) => serializeDepartment(row)) });
});

departmentRouter.get("/options", ...departmentRead, async (req: AuthedRequest, res) => {
  const [heads, orgModules] = await Promise.all([
    prisma.membership.findMany({
      where: { organizationId: req.organizationId, employmentStatus: { not: "exited" } },
      select: {
        id: true,
        employmentStatus: true,
        designation: { select: { name: true } },
        user: { select: { firstName: true, lastName: true, email: true } },
      },
      orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
    }),
    prisma.organizationModule.findMany({ where: { organizationId: req.organizationId } }),
  ]);
  const enabled = new Set(orgModules.filter((row) => row.enabled).map((row) => row.moduleId));
  res.json({
    success: true,
    data: {
      heads: heads.map((row) => ({
        id: row.id,
        name: `${row.user.firstName} ${row.user.lastName}`.trim() || row.user.email,
        title: row.designation?.name ?? null,
        employmentStatus: row.employmentStatus,
      })),
      tools: getModuleCatalog()
        .filter((module) => enabled.has(module.id) && !EMPLOYEE_LOCKED_MODULE_IDS.has(module.id))
        .map((module) => ({
          id: module.id,
          name: module.name,
          description: module.description,
        })),
    },
  });
});

departmentRouter.get("/:departmentId", ...departmentRead, async (req: AuthedRequest, res) => {
  const department = await loadDepartment(req.organizationId!, String(req.params.departmentId));
  if (!department) {
    notFound(res);
    return;
  }
  res.json({ success: true, data: serializeDepartment(department) });
});

type DepartmentRow = NonNullable<Awaited<ReturnType<typeof loadDepartment>>>;

const INSTANCE_MANAGED_MESSAGE =
  "Department names are set by your platform administrator. You can assign a head and update status here.";

const saveDepartment = async (
  req: AuthedRequest,
  res: Parameters<typeof notFound>[0],
  existing?: DepartmentRow,
) => {
  if (!existing) {
    res.status(403).json({
      success: false,
      code: "instance_managed",
      message: "New departments are created in the platform Departments settings.",
    });
    return;
  }

  if (existing.instanceDepartmentId) {
    const requestedName = typeof req.body?.name === "string" ? req.body.name.trim() : existing.name;
    if (requestedName !== existing.name) {
      res.status(403).json({
        success: false,
        code: "instance_managed",
        message: INSTANCE_MANAGED_MESSAGE,
      });
      return;
    }
  }

  const parsed = validateDepartment(req.body ?? {});
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: DEPARTMENT_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  const head = await resolveHead(
    req.organizationId!,
    parsed.values.headEmployeeId,
    existing?.headMembershipId,
  );
  if (!head.ok) {
    res.status(400).json({
      success: false,
      message: DEPARTMENT_MESSAGES.fieldsInvalid,
      fields: { headEmployeeId: DEPARTMENT_MESSAGES.headInvalid },
    });
    return;
  }

  if (await nameTaken(req.organizationId!, parsed.values.nameKey, existing?.id)) {
    res.status(409).json({
      success: false,
      message: DEPARTMENT_MESSAGES.duplicate,
      fields: { name: DEPARTMENT_MESSAGES.duplicate },
    });
    return;
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = existing
        ? await tx.department.update({
            where: { id: existing.id },
            data: {
              name: existing.instanceDepartmentId ? existing.name : parsed.values!.name,
              nameKey: existing.instanceDepartmentId ? existing.nameKey : parsed.values!.nameKey,
              description:
                parsed.values!.description !== undefined
                  ? parsed.values!.description
                  : existing.description,
              headMembershipId: head.id,
              status: parsed.values!.status,
              updatedByUserId: req.user!.id,
            },
            include: departmentInclude,
          })
        : await tx.department.create({
            data: {
              organizationId: req.organizationId!,
              name: parsed.values!.name,
              nameKey: parsed.values!.nameKey,
              description: parsed.values!.description,
              headMembershipId: head.id,
              status: parsed.values!.status,
              createdByUserId: req.user!.id,
              updatedByUserId: req.user!.id,
            },
            include: departmentInclude,
          });

      const serialized = serializeDepartment(row);
      const before = existing ? departmentSnapshot(serializeDepartment(existing)) : null;
      const after = departmentSnapshot(serialized);
      const diff = snapshotDiff(before ?? {}, after);
      const headChanged = Boolean(
        existing && before && before.headEmployeeId !== after.headEmployeeId,
      );
      await writeAuditLog(tx, {
        ...actor,
        action: existing ? "DEPARTMENT_UPDATED" : "DEPARTMENT_CREATED",
        entityType: "department",
        entityId: row.id,
        ...diff,
      });
      if (headChanged && before) {
        await writeAuditLog(tx, {
          ...actor,
          action: "DEPARTMENT_HEAD_CHANGED",
          entityType: "department",
          entityId: row.id,
          changedFields: ["headEmployeeId"],
          previousValues: { headEmployeeId: before.headEmployeeId },
          updatedValues: { headEmployeeId: after.headEmployeeId },
        });
      }
      return serialized;
    });

    res.status(existing ? 200 : 201).json({
      success: true,
      message: existing ? "Department updated successfully." : "Department created successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({
        success: false,
        message: DEPARTMENT_MESSAGES.duplicate,
        fields: { name: DEPARTMENT_MESSAGES.duplicate },
      });
      return;
    }
    res.status(500).json({ success: false, message: DEPARTMENT_MESSAGES.serverError });
  }
};

departmentRouter.post("/", ...departmentWrite, async (req: AuthedRequest, res) => {
  await saveDepartment(req, res);
});

departmentRouter.put("/:departmentId", ...departmentWrite, async (req: AuthedRequest, res) => {
  const department = await loadDepartment(req.organizationId!, String(req.params.departmentId));
  if (!department) {
    notFound(res);
    return;
  }
  await saveDepartment(req, res, department);
});

departmentRouter.patch(
  "/:departmentId/head",
  requireAuth,
  requirePermission("structure.manage"),
  async (req: AuthedRequest, res) => {
    const parsed = z.object({ headEmployeeId: z.string().min(1).nullable() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: DEPARTMENT_MESSAGES.fieldsInvalid,
        fields: { headEmployeeId: DEPARTMENT_MESSAGES.headInvalid },
      });
      return;
    }

    const department = await loadDepartment(req.organizationId!, String(req.params.departmentId));
    if (!department) {
      notFound(res);
      return;
    }
    const head = await resolveHead(
      req.organizationId!,
      parsed.data.headEmployeeId,
      department.headMembershipId,
    );
    if (!head.ok) {
      res.status(400).json({
        success: false,
        message: DEPARTMENT_MESSAGES.fieldsInvalid,
        fields: { headEmployeeId: DEPARTMENT_MESSAGES.headInvalid },
      });
      return;
    }

    const serialized = await prisma.$transaction(async (tx) => {
      const updated = await tx.department.update({
        where: { id: department.id },
        data: { headMembershipId: head.id },
        include: departmentInclude,
      });
      if (department.headMembershipId !== head.id) {
        await writeAuditLog(tx, {
          organizationId: req.organizationId!,
          actorUserId: req.user!.id,
          actorName: actorDisplayName(req.user!),
          action: "DEPARTMENT_HEAD_CHANGED",
          entityType: "department",
          entityId: department.id,
          changedFields: ["headEmployeeId"],
          previousValues: { headEmployeeId: department.headMembershipId },
          updatedValues: { headEmployeeId: head.id },
        });
      }
      return serializeDepartment(updated);
    });
    res.json({ success: true, message: "Department head updated successfully.", data: serialized });
  },
);

departmentRouter.patch(
  "/:departmentId/status",
  ...departmentWrite,
  async (req: AuthedRequest, res) => {
    const parsed = z.object({ status: z.enum(["active", "inactive"]) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid status.",
      });
      return;
    }
    const department = await loadDepartment(req.organizationId!, String(req.params.departmentId));
    if (!department) {
      notFound(res);
      return;
    }
    const before = departmentSnapshot(serializeDepartment(department));
    const updated = await prisma.department.update({
      where: { id: department.id },
      data: { status: parsed.data.status, updatedByUserId: req.user!.id },
      include: departmentInclude,
    });
    const serialized = serializeDepartment(updated);
    const after = departmentSnapshot(serialized);
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user!),
      action:
        parsed.data.status === "inactive" ? "DEPARTMENT_DEACTIVATED" : "DEPARTMENT_REACTIVATED",
      entityType: "department",
      entityId: department.id,
      ...snapshotDiff(before, after),
    });
    res.json({
      success: true,
      message:
        parsed.data.status === "inactive" ? "Department deactivated." : "Department reactivated.",
      data: serialized,
    });
  },
);

departmentRouter.delete("/:departmentId", ...departmentWrite, async (req: AuthedRequest, res) => {
  const department = await loadDepartment(req.organizationId!, String(req.params.departmentId));
  if (!department) {
    notFound(res);
    return;
  }

  if (department.instanceDepartmentId) {
    res.status(403).json({
      success: false,
      code: "instance_managed",
      message:
        "This department is managed in the platform Departments settings and cannot be deleted here.",
    });
    return;
  }

  const dependencies = await countDepartmentDependencies(
    prisma,
    req.organizationId!,
    department.id,
  );
  if (dependencies.total > 0) {
    const parts: string[] = [];
    if (dependencies.employees > 0) {
      parts.push(`${dependencies.employees} ${dependencies.employees === 1 ? "person" : "people"}`);
    }
    if (dependencies.jobRoles > 0) {
      parts.push(`${dependencies.jobRoles} job title${dependencies.jobRoles === 1 ? "" : "s"}`);
    }
    res.status(409).json({
      success: false,
      code: "department_in_use",
      message: parts.length
        ? `This department is linked to ${parts.join(" and ")}. Reassign or remove those links before deleting.`
        : DEPARTMENT_MESSAGES.dependency,
      dependencies,
    });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.department.delete({ where: { id: department.id } });
      const before = departmentSnapshot(serializeDepartment(department));
      const diff = snapshotDiff(before, {});
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "DEPARTMENT_REMOVED",
        entityType: "department",
        entityId: department.id,
        ...diff,
      });
    });
    res.json({ success: true, message: "Department removed successfully." });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      const fallbackDependencies = await countDepartmentDependencies(
        prisma,
        req.organizationId!,
        department.id,
      );
      res.status(409).json({
        success: false,
        code: "department_in_use",
        message: DEPARTMENT_MESSAGES.dependency,
        dependencies: fallbackDependencies,
      });
      return;
    }
    res.status(500).json({ success: false, message: DEPARTMENT_MESSAGES.serverError });
  }
});

export default departmentRouter;
