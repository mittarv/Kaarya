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
import { EMPLOYEE_LOCKED_MODULE_IDS, getModuleCatalog } from "../registry.js";
import { ensureDefaultCompany } from "./company.provision.js";
import { DEPARTMENT_MESSAGES, validateDepartment } from "./department.validation.js";
import { departmentSnapshot, serializeDepartment } from "./serialize-department.js";

const departmentRouter = Router();
const departmentRead = [
  requireAuth,
  requireAnyPermission("structure.view", "structure.manage"),
] as const;
const departmentWrite = [requireAuth, requirePermission("structure.manage")] as const;

const departmentInclude = {
  company: { select: { id: true, name: true } },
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

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: DEPARTMENT_MESSAGES.notFound });
};

const loadDepartment = (organizationId: string, departmentId: string) =>
  prisma.department.findFirst({
    where: { id: departmentId, organizationId },
    include: departmentInclude,
  });

const ensureOrgCompany = async (organizationId: string) => {
  const organization = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!organization) {
    return null;
  }
  return ensureDefaultCompany(prisma, {
    organizationId: organization.id,
    name: organization.legalName || organization.name,
    logoUrl: organization.logoUrl,
    createdByUserId: organization.createdByUserId,
    addressLine1: organization.addressLine1,
    addressLine2: organization.addressLine2,
    city: organization.city,
    country: organization.country,
    postalCode: organization.postalCode,
  });
};

const resolveCompanyId = async (organizationId: string, requestedId: string | null) => {
  if (requestedId) {
    const company = await prisma.company.findFirst({
      where: { id: requestedId, organizationId },
    });
    if (!company || company.status !== "ACTIVE") {
      return { ok: false as const };
    }
    return { ok: true as const, companyId: company.id };
  }

  await ensureOrgCompany(organizationId);
  const company = await prisma.company.findFirst({
    where: { organizationId, status: "ACTIVE" },
    orderBy: { createdAt: "asc" },
  });
  if (!company) {
    return { ok: false as const };
  }
  return { ok: true as const, companyId: company.id };
};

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

departmentRouter.get("/", ...departmentRead, async (req: AuthedRequest, res) => {
  await ensureOrgCompany(req.organizationId!);
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const rows = await prisma.department.findMany({
    where: {
      organizationId: req.organizationId,
      ...(search ? { name: { contains: search } } : {}),
    },
    include: departmentInclude,
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map((row) => serializeDepartment(row)) });
});

departmentRouter.get("/options", ...departmentRead, async (req: AuthedRequest, res) => {
  await ensureOrgCompany(req.organizationId!);
  const [companies, heads, orgModules] = await Promise.all([
    prisma.company.findMany({
      where: { organizationId: req.organizationId, status: "ACTIVE" },
      select: { id: true, name: true },
      orderBy: { createdAt: "asc" },
    }),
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
      companies,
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

const saveDepartment = async (
  req: AuthedRequest,
  res: Parameters<typeof notFound>[0],
  existing?: DepartmentRow,
) => {
  const parsed = validateDepartment(req.body ?? {});
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: DEPARTMENT_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  const company = await resolveCompanyId(req.organizationId!, parsed.values.companyId);
  if (!company.ok) {
    res.status(400).json({
      success: false,
      message: DEPARTMENT_MESSAGES.fieldsInvalid,
      fields: { companyId: DEPARTMENT_MESSAGES.companyInvalid },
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
              name: parsed.values!.name,
              nameKey: parsed.values!.nameKey,
              companyId: company.companyId,
              headMembershipId: head.id,
              updatedByUserId: req.user!.id,
            },
            include: departmentInclude,
          })
        : await tx.department.create({
            data: {
              organizationId: req.organizationId!,
              name: parsed.values!.name,
              nameKey: parsed.values!.nameKey,
              companyId: company.companyId,
              headMembershipId: head.id,
              createdByUserId: req.user!.id,
              updatedByUserId: req.user!.id,
            },
            include: departmentInclude,
          });

      const allowedTools = new Set(
        parsed.values!.tools.filter((moduleId) => !EMPLOYEE_LOCKED_MODULE_IDS.has(moduleId)),
      );
      await tx.departmentModule.deleteMany({
        where: {
          departmentId: row.id,
          ...(allowedTools.size ? { moduleId: { notIn: [...allowedTools] } } : {}),
        },
      });
      if (allowedTools.size) {
        await Promise.all(
          [...allowedTools].map((moduleId) =>
            tx.departmentModule.upsert({
              where: {
                departmentId_moduleId: { departmentId: row.id, moduleId },
              },
              create: { departmentId: row.id, moduleId, allowed: true },
              update: { allowed: true },
            }),
          ),
        );
      }

      const refreshed = await tx.department.findUniqueOrThrow({
        where: { id: row.id },
        include: departmentInclude,
      });
      const serialized = serializeDepartment(refreshed);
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

  const dependencies = await countDepartmentDependencies(
    prisma,
    req.organizationId!,
    department.id,
  );
  if (dependencies.total > 0) {
    res.status(409).json({
      success: false,
      code: "department_in_use",
      message: DEPARTMENT_MESSAGES.dependency,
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
