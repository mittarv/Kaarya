import { Router, type NextFunction, type Response } from "express";
import {
  catalogNameKey,
  syncBusinessUnitReplicas,
  syncCostCenterReplicas,
  syncEmployeeTypeReplicas,
  syncJobTitleReplicas,
  syncLevelReplicas,
  syncRevenueCenterReplicas,
} from "../../lib/instance-structure.js";
import { jobRoleParentKey, normalizeNameKey } from "../../lib/names.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireInstancePanel,
  requireSuperadmin,
  type AuthedRequest,
} from "../../middleware/auth.js";

const router = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const guards = [requireAuth, requireSuperadmin, requireInstancePanel("departments")] as const;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const statusOf = (value: unknown) => (value === "inactive" ? "inactive" : "active");

const duplicate = (res: Response, message: string) => {
  res.status(409).json({ success: false, message });
};

router.get(
  "/job-titles",
  ...guards,
  runAsync(async (_req, res) => {
    const rows = await prisma.instanceJobTitle.findMany({
      include: { department: { select: { id: true, name: true } } },
      orderBy: [{ department: { name: "asc" } }, { name: "asc" }],
    });
    res.json({
      success: true,
      data: rows.map((row) => ({
        id: row.id,
        name: row.name,
        description: row.description,
        status: row.status,
        instanceDepartmentId: row.instanceDepartmentId,
        departmentName: row.department.name,
        createdAt: row.createdAt.toISOString(),
      })),
    });
  }),
);

router.post(
  "/job-titles",
  ...guards,
  runAsync(async (req, res) => {
    const name = text(req.body?.name);
    const instanceDepartmentId = text(req.body?.instanceDepartmentId);
    if (name.length < 2) {
      res.status(400).json({ success: false, message: "Job title name is required." });
      return;
    }
    const department = await prisma.instanceDepartment.findUnique({
      where: { id: instanceDepartmentId },
      select: { id: true },
    });
    if (!department) {
      res.status(400).json({ success: false, message: "Select a department." });
      return;
    }
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const created = await tx.instanceJobTitle.create({
            data: {
              name,
              nameKey: catalogNameKey(name),
              description: text(req.body?.description) || null,
              status: statusOf(req.body?.status),
              instanceDepartmentId,
            },
          });
          await syncJobTitleReplicas(tx, created.id, req.user?.id);
          return created;
        },
        { timeout: 30000 },
      );
      res
        .status(201)
        .json({ success: true, message: "Job title added to every entity.", data: row });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "That job title already exists in this department.");
        return;
      }
      throw error;
    }
  }),
);

router.patch(
  "/job-titles/:id",
  ...guards,
  runAsync(async (req, res) => {
    const existing = await prisma.instanceJobTitle.findUnique({
      where: { id: String(req.params.id) },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        instanceDepartmentId: true,
      },
    });
    if (!existing) {
      res.status(404).json({ success: false, message: "Job title not found." });
      return;
    }
    const name = text(req.body?.name) || existing.name;
    if (name.length < 2) {
      res.status(400).json({ success: false, message: "Job title name is required." });
      return;
    }
    const requestedDepartmentId = text(req.body?.instanceDepartmentId);
    const instanceDepartmentId = requestedDepartmentId || existing.instanceDepartmentId;
    if (requestedDepartmentId) {
      const department = await prisma.instanceDepartment.findUnique({
        where: { id: requestedDepartmentId },
        select: { id: true },
      });
      if (!department) {
        res.status(400).json({ success: false, message: "Select a department." });
        return;
      }
    }
    if (
      existing.status === "active" &&
      req.body?.status !== undefined &&
      statusOf(req.body.status) === "inactive"
    ) {
      const holders = await prisma.membership.count({
        where: {
          designation: { instanceJobTitleId: existing.id, deletedAt: null },
          employmentStatus: { not: "exited" },
        },
      });
      if (holders > 0) {
        res.status(409).json({
          success: false,
          message: `${holders} employee${holders === 1 ? " holds" : "s hold"} this job title. Reassign them before marking it inactive.`,
        });
        return;
      }
    }
    const nameKey = catalogNameKey(name);
    if (instanceDepartmentId !== existing.instanceDepartmentId) {
      const holderCount = await prisma.membership.count({
        where: { designation: { instanceJobTitleId: existing.id, deletedAt: null } },
      });
      if (holderCount > 0) {
        res.status(409).json({
          success: false,
          message:
            holderCount === 1
              ? "1 employee holds this job title. Reassign them before moving it to another department."
              : `${holderCount} employees hold this job title. Reassign them before moving it to another department.`,
        });
        return;
      }
      const linked = await prisma.designation.findMany({
        where: { instanceJobTitleId: existing.id, deletedAt: null },
        select: { organization: { select: { id: true, name: true } } },
      });
      const missingDepartments: string[] = [];
      for (const row of linked) {
        const department = await prisma.department.findFirst({
          where: { organizationId: row.organization.id, instanceDepartmentId },
          select: { id: true },
        });
        if (!department) missingDepartments.push(row.organization.name);
      }
      if (missingDepartments.length) {
        res.status(409).json({
          success: false,
          message: `These entities do not have the target department, so the job title cannot move: ${missingDepartments.join(", ")}.`,
        });
        return;
      }
    }
    const departments = await prisma.department.findMany({
      where: { instanceDepartmentId },
      select: { id: true, organization: { select: { name: true } } },
    });
    const clashNames: string[] = [];
    for (const department of departments) {
      const clash = await prisma.designation.findFirst({
        where: {
          parentKey: jobRoleParentKey(department.id),
          nameKey,
          deletedAt: null,
          OR: [{ instanceJobTitleId: null }, { instanceJobTitleId: { not: existing.id } }],
        },
        select: { id: true },
      });
      if (clash) clashNames.push(department.organization.name);
    }
    if (clashNames.length) {
      duplicate(
        res,
        `That job title already exists in this department for ${clashNames.join(", ")}.`,
      );
      return;
    }
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const updated = await tx.instanceJobTitle.update({
            where: { id: existing.id },
            data: {
              name,
              nameKey: catalogNameKey(name),
              description:
                req.body?.description === undefined
                  ? existing.description
                  : text(req.body.description) || null,
              status: req.body?.status === undefined ? existing.status : statusOf(req.body.status),
              instanceDepartmentId,
            },
          });
          await syncJobTitleReplicas(tx, updated.id, req.user?.id);
          return updated;
        },
        { timeout: 30000 },
      );
      res.json({ success: true, data: row });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
        res.status(404).json({ success: false, message: "Job title not found." });
        return;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "That job title already exists in this department.");
        return;
      }
      throw error;
    }
  }),
);

router.delete(
  "/job-titles/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = String(req.params.id);
    const used = await prisma.membership.count({
      where: { designation: { instanceJobTitleId: id } },
    });
    if (used > 0) {
      res.status(409).json({
        success: false,
        message: "Employees still use this job title. Reassign them before deleting it.",
      });
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.designationPermission.deleteMany({
        where: { designation: { instanceJobTitleId: id } },
      });
      await tx.designation.deleteMany({ where: { instanceJobTitleId: id } });
      await tx.instanceJobTitle.delete({ where: { id } });
    });
    res.json({ success: true, message: "Job title removed from every entity." });
  }),
);

router.get(
  "/levels",
  ...guards,
  runAsync(async (_req, res) => {
    const rows = await prisma.instanceLevel.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });
    res.json({ success: true, data: rows });
  }),
);

router.post(
  "/levels",
  ...guards,
  runAsync(async (req, res) => {
    const name = text(req.body?.name);
    const code = text(req.body?.code);
    if (name.length < 2 || !code) {
      res.status(400).json({ success: false, message: "Level name and code are required." });
      return;
    }
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const created = await tx.instanceLevel.create({
            data: {
              name,
              nameKey: normalizeNameKey(name),
              code,
              codeKey: normalizeNameKey(code),
              sortOrder: Number(req.body?.sortOrder) || 0,
              description: text(req.body?.description) || null,
              status: statusOf(req.body?.status),
            },
          });
          await syncLevelReplicas(tx, created.id);
          return created;
        },
        { timeout: 30000 },
      );
      res.status(201).json({ success: true, message: "Level added to every entity.", data: row });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "A level with that name or code already exists.");
        return;
      }
      throw error;
    }
  }),
);

router.patch(
  "/levels/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.instanceLevel.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Level not found." });
      return;
    }
    const name = text(req.body?.name) || existing.name;
    const code = text(req.body?.code) || existing.code;
    if (name.length < 2 || !code) {
      res.status(400).json({ success: false, message: "Level name and code are required." });
      return;
    }
    const sortOrder =
      req.body?.sortOrder === undefined || req.body?.sortOrder === ""
        ? existing.sortOrder
        : Number(req.body.sortOrder) || 0;
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const updated = await tx.instanceLevel.update({
            where: { id },
            data: {
              name,
              nameKey: normalizeNameKey(name),
              code,
              codeKey: normalizeNameKey(code),
              sortOrder,
              description:
                req.body?.description === undefined
                  ? existing.description
                  : text(req.body.description) || null,
              status: req.body?.status === undefined ? existing.status : statusOf(req.body.status),
            },
          });
          await syncLevelReplicas(tx, updated.id);
          return updated;
        },
        { timeout: 30000 },
      );
      res.json({ success: true, message: "Level updated on every entity.", data: row });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "A level with that name or code already exists.");
        return;
      }
      throw error;
    }
  }),
);

router.delete(
  "/levels/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = String(req.params.id);
    const used = await prisma.membership.count({
      where: { salaryGrade: { instanceLevelId: id } },
    });
    if (used > 0) {
      res.status(409).json({
        success: false,
        message: "Employees still use this level. Reassign them before deleting it.",
      });
      return;
    }
    await prisma.$transaction(async (tx) => {
      await tx.salaryGrade.deleteMany({ where: { instanceLevelId: id } });
      await tx.instanceLevel.delete({ where: { id } });
    });
    res.json({ success: true, message: "Level removed from every entity." });
  }),
);

router.get(
  "/employee-types",
  ...guards,
  runAsync(async (_req, res) => {
    const rows = await prisma.instanceEmployeeType.findMany({ orderBy: { name: "asc" } });
    res.json({ success: true, data: rows });
  }),
);

router.post(
  "/employee-types",
  ...guards,
  runAsync(async (req, res) => {
    const name = text(req.body?.name);
    if (name.length < 2) {
      res.status(400).json({ success: false, message: "Employee type name is required." });
      return;
    }
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const created = await tx.instanceEmployeeType.create({
            data: {
              name,
              nameKey: normalizeNameKey(name),
              code: text(req.body?.code) || null,
              description: text(req.body?.description) || null,
              isDefault: req.body?.isDefault === true,
            },
          });
          await syncEmployeeTypeReplicas(tx, created.id);
          return created;
        },
        { timeout: 30000 },
      );
      res
        .status(201)
        .json({ success: true, message: "Employee type added to every entity.", data: row });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "That employee type already exists.");
        return;
      }
      throw error;
    }
  }),
);

router.patch(
  "/employee-types/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.instanceEmployeeType.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Employee type not found." });
      return;
    }
    const name = text(req.body?.name) || existing.name;
    if (name.length < 2) {
      res.status(400).json({ success: false, message: "Employee type name is required." });
      return;
    }
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const updated = await tx.instanceEmployeeType.update({
            where: { id },
            data: {
              name,
              nameKey: normalizeNameKey(name),
              code: req.body?.code === undefined ? existing.code : text(req.body.code) || null,
              description:
                req.body?.description === undefined
                  ? existing.description
                  : text(req.body.description) || null,
            },
          });
          await syncEmployeeTypeReplicas(tx, updated.id);
          return updated;
        },
        { timeout: 30000 },
      );
      res.json({ success: true, message: "Employee type updated on every entity.", data: row });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "That employee type already exists.");
        return;
      }
      throw error;
    }
  }),
);

router.delete(
  "/employee-types/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = String(req.params.id);
    await prisma.$transaction(async (tx) => {
      await tx.employeeType.deleteMany({ where: { instanceEmployeeTypeId: id } });
      await tx.instanceEmployeeType.delete({ where: { id } });
    });
    res.json({ success: true, message: "Employee type removed from every entity." });
  }),
);

const centerRoutes = (kind: "cost" | "revenue") => {
  const path = kind === "cost" ? "/cost-centers" : "/revenue-centers";
  const label = kind === "cost" ? "Cost center" : "Revenue center";

  router.get(
    path,
    ...guards,
    runAsync(async (_req, res) => {
      const rows =
        kind === "cost"
          ? await prisma.instanceCostCenter.findMany({
              orderBy: { name: "asc" },
              include: { _count: { select: { replicas: true } } },
            })
          : await prisma.instanceRevenueCenter.findMany({
              orderBy: { name: "asc" },
              include: { _count: { select: { replicas: true } } },
            });
      res.json({
        success: true,
        data: rows.map((r) => ({
          ...r,
          entityCount: (r as unknown as { _count?: { replicas: number } })._count?.replicas ?? 0,
        })),
      });
    }),
  );

  router.post(
    path,
    ...guards,
    runAsync(async (req, res) => {
      const name = text(req.body?.name);
      const code = text(req.body?.code);
      if (name.length < 2 || !code) {
        res.status(400).json({ success: false, message: `${label} name and code are required.` });
        return;
      }
      try {
        const row = await prisma.$transaction(
          async (tx) => {
            const data = {
              name,
              nameKey: normalizeNameKey(name),
              code,
              codeKey: normalizeNameKey(code),
              status: statusOf(req.body?.status),
            };
            const created =
              kind === "cost"
                ? await tx.instanceCostCenter.create({ data })
                : await tx.instanceRevenueCenter.create({ data });
            if (kind === "cost") {
              await syncCostCenterReplicas(tx, created.id);
            } else {
              await syncRevenueCenterReplicas(tx, created.id);
            }
            return created;
          },
          { timeout: 30000 },
        );
        res
          .status(201)
          .json({ success: true, message: `${label} added to every entity.`, data: row });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          duplicate(res, `A ${label.toLowerCase()} with that name or code already exists.`);
          return;
        }
        throw error;
      }
    }),
  );

  router.patch(
    `${path}/:id`,
    ...guards,
    runAsync(async (req, res) => {
      const id = String(req.params.id);
      const existing =
        kind === "cost"
          ? await prisma.instanceCostCenter.findUnique({ where: { id } })
          : await prisma.instanceRevenueCenter.findUnique({ where: { id } });
      if (!existing) {
        res.status(404).json({ success: false, message: `${label} not found.` });
        return;
      }
      const name = text(req.body?.name) || existing.name;
      const code = text(req.body?.code) || existing.code;
      if (name.length < 2 || !code) {
        res.status(400).json({ success: false, message: `${label} name and code are required.` });
        return;
      }
      try {
        const row = await prisma.$transaction(
          async (tx) => {
            const data = {
              name,
              nameKey: normalizeNameKey(name),
              code,
              codeKey: normalizeNameKey(code),
              status: req.body?.status === undefined ? existing.status : statusOf(req.body.status),
            };
            const updated =
              kind === "cost"
                ? await tx.instanceCostCenter.update({ where: { id }, data })
                : await tx.instanceRevenueCenter.update({ where: { id }, data });
            if (kind === "cost") {
              await syncCostCenterReplicas(tx, updated.id);
            } else {
              await syncRevenueCenterReplicas(tx, updated.id);
            }
            return updated;
          },
          { timeout: 30000 },
        );
        res.json({ success: true, message: `${label} updated on every entity.`, data: row });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          duplicate(res, `A ${label.toLowerCase()} with that name or code already exists.`);
          return;
        }
        throw error;
      }
    }),
  );

  router.delete(
    `${path}/:id`,
    ...guards,
    runAsync(async (req, res) => {
      const id = String(req.params.id);
      const used =
        kind === "cost"
          ? await prisma.membershipCostCenterAssignment.count({
              where: { costCenter: { instanceCostCenterId: id } },
            })
          : await prisma.membershipRevenueCenterAssignment.count({
              where: { revenueCenter: { instanceRevenueCenterId: id } },
            });
      if (used > 0) {
        res.status(409).json({
          success: false,
          message: `Employees are still assigned to this ${label.toLowerCase()}.`,
        });
        return;
      }
      await prisma.$transaction(async (tx) => {
        if (kind === "cost") {
          await tx.costCenter.deleteMany({ where: { instanceCostCenterId: id } });
          await tx.instanceCostCenter.delete({ where: { id } });
        } else {
          await tx.revenueCenter.deleteMany({ where: { instanceRevenueCenterId: id } });
          await tx.instanceRevenueCenter.delete({ where: { id } });
        }
      });
      res.json({ success: true, message: `${label} removed from every entity.` });
    }),
  );
};

centerRoutes("cost");
centerRoutes("revenue");

const serializeBusinessUnit = (row: {
  id: string;
  name: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  _count?: { replicas: number };
}) => ({
  id: row.id,
  name: row.name,
  status: row.status,
  ...(row._count !== undefined ? { entityCount: row._count.replicas } : {}),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

router.get(
  "/business-units",
  ...guards,
  runAsync(async (_req, res) => {
    const rows = await prisma.instanceBusinessUnit.findMany({
      orderBy: { name: "asc" },
      include: { _count: { select: { replicas: true } } },
    });
    res.json({ success: true, data: rows.map(serializeBusinessUnit) });
  }),
);

router.post(
  "/business-units",
  ...guards,
  runAsync(async (req, res) => {
    const name = text(req.body?.name);
    if (name.length < 2 || name.length > 191) {
      res.status(400).json({
        success: false,
        message: "Business unit name must be between 2 and 191 characters.",
      });
      return;
    }
    if (
      req.body?.status !== undefined &&
      req.body.status !== "active" &&
      req.body.status !== "inactive"
    ) {
      res.status(400).json({
        success: false,
        message: "Status must be either 'active' or 'inactive'.",
      });
      return;
    }
    const nameKey = normalizeNameKey(name);
    const existing = await prisma.instanceBusinessUnit.findUnique({
      where: { nameKey },
      select: { id: true },
    });
    if (existing) {
      duplicate(res, "A business unit with that name already exists.");
      return;
    }
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const created = await tx.instanceBusinessUnit.create({
            data: {
              name,
              nameKey,
              status: statusOf(req.body?.status),
              createdByUserId: req.user!.id,
              updatedByUserId: req.user!.id,
            },
          });
          await syncBusinessUnitReplicas(tx, created.id, req.user!.id);
          return created;
        },
        { timeout: 30000 },
      );
      res.status(201).json({
        success: true,
        message: "Business unit added to every entity.",
        data: serializeBusinessUnit(row),
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "A business unit with that name already exists.");
        return;
      }
      throw error;
    }
  }),
);

router.patch(
  "/business-units/:id",
  ...guards,
  runAsync(async (req, res) => {
    const id = String(req.params.id);
    const existing = await prisma.instanceBusinessUnit.findUnique({ where: { id } });
    if (!existing) {
      res.status(404).json({ success: false, message: "Business unit not found." });
      return;
    }
    const nameProvided = req.body?.name !== undefined;
    const name = nameProvided ? text(req.body.name) : existing.name;
    if (name.length < 2 || name.length > 191) {
      res.status(400).json({
        success: false,
        message: "Business unit name must be between 2 and 191 characters.",
      });
      return;
    }
    if (
      req.body?.status !== undefined &&
      req.body.status !== "active" &&
      req.body.status !== "inactive"
    ) {
      res.status(400).json({
        success: false,
        message: "Status must be either 'active' or 'inactive'.",
      });
      return;
    }
    const nameKey = normalizeNameKey(name);
    const conflict = await prisma.instanceBusinessUnit.findFirst({
      where: { nameKey, id: { not: id } },
      select: { id: true },
    });
    if (conflict) {
      duplicate(res, "A business unit with that name already exists.");
      return;
    }
    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const updated = await tx.instanceBusinessUnit.update({
            where: { id },
            data: {
              name,
              nameKey,
              status: req.body?.status === undefined ? existing.status : statusOf(req.body.status),
              updatedByUserId: req.user!.id,
            },
          });
          await syncBusinessUnitReplicas(tx, updated.id, req.user!.id);
          return updated;
        },
        { timeout: 30000 },
      );
      res.json({
        success: true,
        message: "Business unit updated on every entity.",
        data: serializeBusinessUnit(row),
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        duplicate(res, "A business unit with that name already exists.");
        return;
      }
      throw error;
    }
  }),
);

export default router;
