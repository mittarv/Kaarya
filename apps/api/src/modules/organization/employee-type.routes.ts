import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";

export const DEFAULT_EMPLOYEE_TYPES = [
  { name: "User", code: "USER", description: "Standard user account", isDefault: true },
  { name: "Full-time", code: "FT", description: "Regular full-time employee", isDefault: false },
  { name: "Part-time", code: "PT", description: "Part-time employee", isDefault: false },
  { name: "Contract", code: "CT", description: "Contractor or consultant", isDefault: false },
  { name: "Intern", code: "IN", description: "Intern or trainee", isDefault: false },
];

export const ensureDefaultEmployeeTypes = async (organizationId: string) => {
  const count = await prisma.employeeType.count({ where: { organizationId } });
  if (count === 0) {
    await prisma.employeeType.createMany({
      data: DEFAULT_EMPLOYEE_TYPES.map((type) => ({
        organizationId,
        name: type.name,
        code: type.code,
        description: type.description,
        isDefault: type.isDefault,
      })),
      skipDuplicates: true,
    });
  }
};

const employeeTypeRouter = Router();
const readGuards = [
  requireAuth,
  requireAnyPermission("structure.view", "structure.manage"),
] as const;
const writeGuards = [requireAuth, requirePermission("structure.manage")] as const;

const employeeTypeSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  code: z.string().trim().max(32).optional().nullable(),
  description: z.string().trim().max(500).optional().nullable(),
  isDefault: z.boolean().optional(),
});

const serializeEmployeeType = (type: any) => ({
  id: type.id,
  name: type.name,
  code: type.code,
  description: type.description,
  isDefault: type.isDefault,
});

employeeTypeRouter.get("/", ...readGuards, async (req: AuthedRequest, res: import("express").Response) => {
  const organizationId = req.organizationId!;
  await ensureDefaultEmployeeTypes(organizationId);

  const types = await prisma.employeeType.findMany({
    where: { organizationId },
    orderBy: [{ isDefault: "desc" }, { name: "asc" }],
  });

  res.json({ success: true, data: types.map(serializeEmployeeType) });
});

employeeTypeRouter.post("/", ...writeGuards, async (req: AuthedRequest, res: import("express").Response) => {
  const organizationId = req.organizationId!;
  const parsed = employeeTypeSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid employee type details.",
    });
    return;
  }

  const existing = await prisma.employeeType.findFirst({
    where: { organizationId, name: parsed.data.name },
  });

  if (existing) {
    res.status(400).json({
      success: false,
      message: "An employee type with this name already exists.",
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

  res.json({
    success: true,
    message: "Employee type created.",
    data: serializeEmployeeType(result),
  });
});

employeeTypeRouter.patch("/:id", ...writeGuards, async (req: AuthedRequest, res: import("express").Response) => {
  const organizationId = req.organizationId!;
  const id = String(req.params.id);
  const parsed = employeeTypeSchema.partial().safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid employee type details.",
    });
    return;
  }

  const existing = await prisma.employeeType.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Employee type not found." });
    return;
  }

  if (parsed.data.name && parsed.data.name !== existing.name) {
    const clash = await prisma.employeeType.findFirst({
      where: { organizationId, name: parsed.data.name, id: { not: id } },
    });
    if (clash) {
      res.status(409).json({
        success: false,
        message: "An employee type with this name already exists.",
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
    message: "Employee type updated.",
    data: serializeEmployeeType(updated),
  });
});

employeeTypeRouter.delete("/:id", ...writeGuards, async (req: AuthedRequest, res: import("express").Response) => {
  const organizationId = req.organizationId!;
  const id = String(req.params.id);

  const existing = await prisma.employeeType.findFirst({
    where: { id, organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Employee type not found." });
    return;
  }

  const inUse = await prisma.membership.findFirst({
    where: { organizationId, employmentType: existing.name },
  });
  if (inUse) {
    res.status(409).json({
      success: false,
      message: "Cannot delete this employee type because active employees are assigned to it.",
    });
    return;
  }

  await prisma.employeeType.delete({ where: { id } });

  res.json({
    success: true,
    message: "Employee type removed.",
  });
});

export default employeeTypeRouter;
