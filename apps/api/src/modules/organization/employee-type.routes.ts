import { Router, type NextFunction, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { rejectEntityStructureWrite } from "../../lib/structure-catalog-guard.js";
import { DEFAULT_EMPLOYEE_TYPES, ensureDefaultEmployeeTypes } from "./employee-type.provision.js";
import { EMPLOYEE_TYPE_MESSAGES, employeeTypeSchema } from "./employee-type.validation.js";
import { serializeEmployeeType } from "./serialize-employee-type.js";

// Re-export provisioning utilities for backward-compatibility with other modules
export { DEFAULT_EMPLOYEE_TYPES, ensureDefaultEmployeeTypes };

const employeeTypeRouter = Router();

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

/**
 * Middleware chains for Employee Type routes.
 * - readGuards: requires authentication and either 'structure.view' or 'structure.manage' permission.
 * - writeGuards: authenticated structure.manage, then rejected. Catalog edits
 *   belong to the organization superadmin.
 */
const readGuards = [
  requireAuth,
  requireAnyPermission("structure.view", "structure.manage"),
] as const;

const writeGuards = [
  requireAuth,
  requirePermission("structure.manage"),
  rejectEntityStructureWrite,
] as const;

/**
 * Standard not-found response helper.
 */
const sendNotFound = (res: Response) => {
  res.status(404).json({ success: false, message: EMPLOYEE_TYPE_MESSAGES.notFound });
};

/**
 * GET /api/org/employee-types
 *
 * Retrieves all configured employee types for the authenticated organization.
 * Automatically provisions the standard default types if none exist yet.
 *
 * @access Authenticated, structure.view | structure.manage
 * @returns 200 { success: true, data: EmployeeType[] }
 */
employeeTypeRouter.get(
  "/",
  ...readGuards,
  runAsync(async (req: AuthedRequest, res: Response) => {
    const organizationId = req.organizationId!;
    await ensureDefaultEmployeeTypes(organizationId);

    const types = await prisma.employeeType.findMany({
      where: {
        organizationId,
        NOT: {
          name: { in: ["User", "user", "Employee", "employee"] },
        },
      },
      orderBy: [{ isDefault: "desc" }, { name: "asc" }],
    });

    res.json({ success: true, data: types.map(serializeEmployeeType) });
  }),
);

/**
 * POST /api/org/employee-types
 *
 * Creates a new employee type within the authenticated organization.
 * Validates unique name constraint within the organization.
 * If set as default, resets any existing default employee type.
 *
 * @access Authenticated, structure.manage
 * @body { name: string, code?: string | null, description?: string | null, isDefault?: boolean }
 * @returns 201 { success: true, message: string, data: EmployeeType }
 * @returns 400 Validation error or duplicate name
 */
employeeTypeRouter.post(
  "/",
  ...writeGuards,
  runAsync(async (req: AuthedRequest, res: Response) => {
    const organizationId = req.organizationId!;
    const parsed = employeeTypeSchema.safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? EMPLOYEE_TYPE_MESSAGES.invalidDetails,
      });
      return;
    }

    const lowerName = parsed.data.name.trim().toLowerCase();
    if (lowerName === "user" || lowerName === "employee") {
      res.status(400).json({
        success: false,
        message: 'Employment type cannot be "User" or "Employee".',
      });
      return;
    }

    const existing = await prisma.employeeType.findFirst({
      where: { organizationId, name: parsed.data.name },
    });

    if (existing) {
      res.status(400).json({
        success: false,
        message: EMPLOYEE_TYPE_MESSAGES.duplicate,
      });
      return;
    }

    if (parsed.data.isDefault) {
      await prisma.employeeType.updateMany({
        where: { organizationId },
        data: { isDefault: false },
      });
    }

    const result = await prisma.employeeType.create({
      data: {
        organizationId,
        name: parsed.data.name,
        code: parsed.data.code,
        description: parsed.data.description,
        isDefault: parsed.data.isDefault ?? false,
      },
    });

    res.status(201).json({
      success: true,
      message: EMPLOYEE_TYPE_MESSAGES.created,
      data: serializeEmployeeType(result),
    });
  }),
);

/**
 * PATCH /api/org/employee-types/:id
 *
 * Partially updates an existing employee type.
 * Prevents name collision with other types in the same organization.
 * If setting as default, resets default on other employee types.
 *
 * @access Authenticated, structure.manage
 * @param id EmployeeType ID
 * @body Partial<{ name: string, code?: string | null, description?: string | null, isDefault?: boolean }>
 * @returns 200 { success: true, message: string, data: EmployeeType }
 * @returns 400 Validation error
 * @returns 404 Employee type not found
 * @returns 409 Duplicate name clash
 */
employeeTypeRouter.patch(
  "/:id",
  ...writeGuards,
  runAsync(async (req: AuthedRequest, res: Response) => {
    const organizationId = req.organizationId!;
    const id = String(req.params.id);
    const parsed = employeeTypeSchema.partial().safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? EMPLOYEE_TYPE_MESSAGES.invalidDetails,
      });
      return;
    }

    const existing = await prisma.employeeType.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      sendNotFound(res);
      return;
    }

    if (parsed.data.name && parsed.data.name !== existing.name) {
      const clash = await prisma.employeeType.findFirst({
        where: { organizationId, name: parsed.data.name, id: { not: id } },
      });
      if (clash) {
        res.status(409).json({
          success: false,
          message: EMPLOYEE_TYPE_MESSAGES.duplicate,
        });
        return;
      }
    }

    if (parsed.data.isDefault) {
      await prisma.employeeType.updateMany({
        where: { organizationId, id: { not: id } },
        data: { isDefault: false },
      });
    }

    const updated = await prisma.employeeType.update({
      where: { id },
      data: {
        name: parsed.data.name ?? undefined,
        code: parsed.data.code === undefined ? undefined : parsed.data.code || null,
        description:
          parsed.data.description === undefined ? undefined : parsed.data.description || null,
        isDefault: parsed.data.isDefault ?? undefined,
      },
    });

    res.json({
      success: true,
      message: EMPLOYEE_TYPE_MESSAGES.updated,
      data: serializeEmployeeType(updated),
    });
  }),
);

/**
 * DELETE /api/org/employee-types/:id
 *
 * Removes an employee type from the organization.
 * Refuses deletion if active employee memberships are currently assigned to this type.
 *
 * @access Authenticated, structure.manage
 * @param id EmployeeType ID
 * @returns 200 { success: true, message: string }
 * @returns 404 Employee type not found
 * @returns 409 In-use conflict
 */
employeeTypeRouter.delete(
  "/:id",
  ...writeGuards,
  runAsync(async (req: AuthedRequest, res: Response) => {
    const organizationId = req.organizationId!;
    const id = String(req.params.id);

    const existing = await prisma.employeeType.findFirst({
      where: { id, organizationId },
    });
    if (!existing) {
      sendNotFound(res);
      return;
    }

    const inUse = await prisma.membership.findFirst({
      where: { organizationId, employmentType: existing.name },
    });
    if (inUse) {
      res.status(409).json({
        success: false,
        message: EMPLOYEE_TYPE_MESSAGES.inUse,
      });
      return;
    }

    await prisma.employeeType.delete({ where: { id } });

    res.json({
      success: true,
      message: EMPLOYEE_TYPE_MESSAGES.deleted,
    });
  }),
);

export default employeeTypeRouter;
