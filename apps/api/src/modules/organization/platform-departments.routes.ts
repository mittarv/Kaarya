import { Router, type NextFunction, type Response } from "express";
import {
  deleteInstanceDepartmentIfAllowed,
  listOrganizationsForProvision,
  syncReplicasForInstanceDepartment,
} from "../../lib/instance-departments.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireInstancePanel,
  requireSuperadmin,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { DEPARTMENT_MESSAGES, validateDepartment } from "./department.validation.js";
import { serializeInstanceDepartment } from "./serialize-instance-department.js";

const router = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const guards = [requireAuth, requireSuperadmin, requireInstancePanel("departments")] as const;

router.get(
  "/",
  ...guards,
  runAsync(async (_req, res) => {
    const rows = await prisma.instanceDepartment.findMany({ orderBy: { name: "asc" } });
    res.json({ success: true, data: rows.map(serializeInstanceDepartment) });
  }),
);

router.post(
  "/",
  ...guards,
  runAsync(async (req, res) => {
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

    const taken = await prisma.instanceDepartment.findFirst({
      where: { nameKey: parsed.values.nameKey },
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

    try {
      const row = await prisma.$transaction(
        async (tx) => {
          const created = await tx.instanceDepartment.create({
            data: {
              name: parsed.values!.name,
              nameKey: parsed.values!.nameKey,
              status: parsed.values!.status,
              createdByUserId: req.user!.id,
              updatedByUserId: req.user!.id,
            },
          });
          const orgs = await listOrganizationsForProvision(tx);
          if (orgs.length) {
            await tx.department.createMany({
              data: orgs.map((org) => ({
                organizationId: org.id,
                instanceDepartmentId: created.id,
                name: created.name,
                nameKey: created.nameKey,
                status: created.status,
                createdByUserId: req.user!.id,
                updatedByUserId: req.user!.id,
              })),
            });
          }
          return created;
        },
        { timeout: 30000 },
      );

      res.status(201).json({
        success: true,
        message: "Department created for all entities.",
        data: serializeInstanceDepartment(row),
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        res.status(409).json({
          success: false,
          message: DEPARTMENT_MESSAGES.duplicate,
          fields: { name: DEPARTMENT_MESSAGES.duplicate },
          code: "duplicate",
        });
        return;
      }
      throw error;
    }
  }),
);

router.patch(
  "/:departmentId",
  ...guards,
  runAsync(async (req, res) => {
    const departmentId = String(req.params.departmentId ?? "");
    const existing = await prisma.instanceDepartment.findUnique({ where: { id: departmentId } });
    if (!existing) {
      res
        .status(404)
        .json({ success: false, message: DEPARTMENT_MESSAGES.notFound, code: "not_found" });
      return;
    }

    const parsed = validateDepartment({
      name: req.body?.name ?? existing.name,
      status: req.body?.status ?? existing.status,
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

    if (existing.status === "active" && parsed.values.status !== "active") {
      const employees = await prisma.membership.count({
        where: {
          department: { instanceDepartmentId: existing.id },
          employmentStatus: { not: "exited" },
        },
      });
      if (employees > 0) {
        res.status(409).json({
          success: false,
          code: "department_in_use",
          message: `${employees} employee${employees === 1 ? " is" : "s are"} still in this department across entities. Reassign them before marking it inactive.`,
        });
        return;
      }
    }

    if (parsed.values.nameKey !== existing.nameKey) {
      const taken = await prisma.instanceDepartment.findFirst({
        where: { nameKey: parsed.values.nameKey, id: { not: existing.id } },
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

    const updated = await prisma.$transaction(async (tx) => {
      const row = await tx.instanceDepartment.update({
        where: { id: existing.id },
        data: {
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          status: parsed.values!.status,
          updatedByUserId: req.user!.id,
        },
      });
      const statusChanged = row.status !== existing.status;
      await syncReplicasForInstanceDepartment(
        tx,
        row.id,
        {
          name: row.name,
          nameKey: row.nameKey,
          ...(statusChanged ? { status: row.status } : {}),
        },
        req.user!.id,
      );
      return row;
    });

    res.json({
      success: true,
      message: "Department updated for all entities.",
      data: serializeInstanceDepartment(updated),
    });
  }),
);

router.delete(
  "/:departmentId",
  ...guards,
  runAsync(async (req, res) => {
    const departmentId = String(req.params.departmentId ?? "");
    const existing = await prisma.instanceDepartment.findUnique({ where: { id: departmentId } });
    if (!existing) {
      res
        .status(404)
        .json({ success: false, message: DEPARTMENT_MESSAGES.notFound, code: "not_found" });
      return;
    }

    const result = await prisma.$transaction(async (tx) =>
      deleteInstanceDepartmentIfAllowed(tx, existing.id),
    );
    if (!result.ok) {
      res.status(409).json({
        success: false,
        code: "department_in_use",
        message: result.message,
        dependencies: result.dependencies,
      });
      return;
    }

    res.json({
      success: true,
      message: `Department “${existing.name}” removed from all entities.`,
    });
  }),
);

export default router;
