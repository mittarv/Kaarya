import { Router } from "express";
import { z } from "zod";
import { isIndiaCountry } from "../../lib/country-catalog.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import { seedOrgRoles } from "../../lib/permissions.js";
import { prisma } from "../../lib/prisma.js";
import { saveOrgLogo } from "../../lib/uploads.js";
import {
  requireAuth,
  requireAnyPermission,
  requireOrgMember,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { EMPLOYEE_LOCKED_MODULE_IDS, getModuleCatalog } from "../registry.js";
import { syncPrimaryCompanyFromOrg } from "./company.provision.js";

const workspaceRouter = Router();
const member = [requireAuth, requireOrgMember] as const;
const companyAdmin = [requireAuth, requirePermission("company.manage")] as const;
const toolsAdmin = [requireAuth, requirePermission("tools.manage")] as const;
const structureAdmin = [requireAuth, requirePermission("structure.manage")] as const;
const structureRead = [
  requireAuth,
  requireAnyPermission("structure.manage", "people.read"),
] as const;

const optionalText = z.string().trim().max(191).optional().nullable();

const profileSchema = z.object({
  legalName: optionalText,
  industry: optionalText,
  website: optionalText,
  phone: optionalText,
  timezone: optionalText,
  currency: z.string().trim().max(8).optional().nullable(),
  country: optionalText,
  city: optionalText,
  addressLine1: optionalText,
  addressLine2: optionalText,
  postalCode: z.string().trim().max(32).optional().nullable(),
  taxId: optionalText,
  registrationNumber: optionalText,
  cin: optionalText,
  fiscalYearStartMonth: z.number().int().min(1).max(12).optional().nullable(),
  onboardingComplete: z.boolean().optional(),
});

const publicOrg = <T extends { googleClientSecret?: string | null }>(organization: T) => {
  const { googleClientSecret: _secret, ...safe } = organization;
  return safe;
};

const withCatalog = (
  rows: Array<{ moduleId: string; enabled: boolean; employeeAccess: boolean }>,
) => {
  const enabled = new Map(rows.map((row) => [row.moduleId, row]));
  return getModuleCatalog()
    .filter((module) => enabled.get(module.id)?.enabled)
    .map((module) => ({
      ...module,
      employeeAccess: enabled.get(module.id)?.employeeAccess ?? module.employeeDefault,
      employeeLocked: EMPLOYEE_LOCKED_MODULE_IDS.has(module.id),
    }));
};

workspaceRouter.get("/workspace", ...member, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  await seedOrgRoles(prisma, organizationId);
  const [
    organization,
    modules,
    departmentCount,
    gradeCount,
    designationCount,
    peopleCount,
    overrides,
  ] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId } }),
    prisma.organizationModule.findMany({ where: { organizationId } }),
    prisma.department.count({ where: { organizationId } }),
    prisma.salaryGrade.count({ where: { organizationId } }),
    prisma.designation.count({ where: { organizationId } }),
    prisma.membership.count({ where: { organizationId } }),
    req.membershipId
      ? prisma.membershipModule.findMany({ where: { membershipId: req.membershipId } })
      : Promise.resolve([]),
  ]);
  if (!organization) {
    res.status(404).json({ success: false, message: "Organization not found." });
    return;
  }

  const catalog = withCatalog(modules);
  const overrideMap = new Map(overrides.map((row) => [row.moduleId, row.allowed]));
  const isAdmin = req.membershipRole === "org_admin";
  const visible = isAdmin
    ? catalog
    : catalog.filter((module) => {
        if (module.employeeLocked) return false;
        if (overrideMap.has(module.id)) return Boolean(overrideMap.get(module.id));
        return module.employeeAccess;
      });
  res.json({
    success: true,
    data: {
      role: req.membershipRole,
      permissions: req.permissions || [],
      organization: publicOrg(organization),
      modules: visible,
      catalog: isAdmin || (req.permissions || []).includes("tools.manage") ? catalog : visible,
      stats: {
        departments: departmentCount,
        salaryGrades: gradeCount,
        designations: designationCount,
        people: peopleCount,
      },
    },
  });
});

workspaceRouter.patch("/profile", ...companyAdmin, async (req: AuthedRequest, res) => {
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid company profile.",
    });
    return;
  }

  const existing = await prisma.organization.findUnique({ where: { id: req.organizationId } });
  if (!existing) {
    res.status(404).json({ success: false, message: "Organization not found." });
    return;
  }

  const cin = parsed.data.cin === undefined ? existing.cin : parsed.data.cin;
  const legalName =
    parsed.data.legalName === undefined ? existing.legalName : parsed.data.legalName;
  const country = parsed.data.country === undefined ? existing.country : parsed.data.country;
  if (!legalName?.trim()) {
    res.status(400).json({
      success: false,
      code: "legal_name_required",
      message: parsed.data.onboardingComplete
        ? "Legal name is required to complete company details."
        : "Legal name is required.",
    });
    return;
  }
  // CIN is an India corporate identifier — only require it for Indian organizations.
  if (isIndiaCountry(country) && !cin?.trim()) {
    res.status(400).json({
      success: false,
      code: "cin_required",
      message: parsed.data.onboardingComplete
        ? "CIN is required for Indian organizations to complete company details."
        : "CIN is required for Indian organizations.",
    });
    return;
  }

  const { onboardingComplete, ...profile } = parsed.data;
  const organization = await prisma.organization.update({
    where: { id: req.organizationId },
    data: {
      ...profile,
      ...(onboardingComplete === undefined ? {} : { onboardingComplete }),
    },
  });
  await syncPrimaryCompanyFromOrg(prisma, organization, req.user?.id);
  res.json({ success: true, message: "Company profile saved.", data: publicOrg(organization) });
});

workspaceRouter.post("/profile/logo", ...companyAdmin, async (req: AuthedRequest, res) => {
  const parsed = z.object({ dataUrl: z.string().min(20) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Choose a logo image." });
    return;
  }
  try {
    const logoUrl = await saveOrgLogo(req.organizationId!, parsed.data.dataUrl);
    const organization = await prisma.organization.update({
      where: { id: req.organizationId },
      data: { logoUrl },
    });
    res.json({ success: true, message: "Logo saved.", data: { logoUrl: organization.logoUrl } });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error instanceof Error ? error.message : "Could not save logo.",
    });
  }
});

workspaceRouter.patch("/modules", ...toolsAdmin, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({ employeeAccess: z.record(z.string(), z.boolean()) })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid tool access." });
    return;
  }
  const rows = await prisma.organizationModule.findMany({
    where: { organizationId: req.organizationId },
  });
  await prisma.$transaction(
    rows.map((row) =>
      prisma.organizationModule.update({
        where: { id: row.id },
        data: {
          employeeAccess: EMPLOYEE_LOCKED_MODULE_IDS.has(row.moduleId)
            ? false
            : Object.hasOwn(parsed.data.employeeAccess, row.moduleId)
              ? Boolean(parsed.data.employeeAccess[row.moduleId])
              : row.employeeAccess,
        },
      }),
    ),
  );
  const refreshed = await prisma.organizationModule.findMany({
    where: { organizationId: req.organizationId },
  });
  res.json({
    success: true,
    message: "Employee tool access updated.",
    data: withCatalog(refreshed),
  });
});

const deptSchema = z.object({
  name: z.string().trim().min(2),
  code: optionalText,
  description: optionalText,
});

workspaceRouter.get("/departments", ...structureRead, async (req: AuthedRequest, res) => {
  const rows = await prisma.department.findMany({
    where: { organizationId: req.organizationId },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows });
});

workspaceRouter.post("/departments", ...structureAdmin, async (req: AuthedRequest, res) => {
  const parsed = deptSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid department." });
    return;
  }
  const row = await prisma.department.create({
    data: {
      organizationId: req.organizationId!,
      name: parsed.data.name,
      code: parsed.data.code || null,
      description: parsed.data.description || null,
    },
  });
  res.status(201).json({ success: true, message: "Department added.", data: row });
});

workspaceRouter.patch("/departments/:id", ...structureAdmin, async (req: AuthedRequest, res) => {
  const parsed = deptSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid department." });
    return;
  }
  const row = await prisma.department.updateMany({
    where: { id: String(req.params.id), organizationId: req.organizationId },
    data: parsed.data,
  });
  if (!row.count) {
    res.status(404).json({ success: false, message: "Department not found." });
    return;
  }
  res.json({ success: true, message: "Department updated." });
});

workspaceRouter.delete("/departments/:id", ...structureAdmin, async (req: AuthedRequest, res) => {
  await prisma.department.deleteMany({
    where: { id: String(req.params.id), organizationId: req.organizationId },
  });
  res.json({ success: true, message: "Department removed." });
});

const gradeSchema = z.object({
  name: z.string().trim().min(1),
  code: optionalText,
  minAmount: z.number().int().nonnegative().optional().nullable(),
  maxAmount: z.number().int().nonnegative().optional().nullable(),
  currency: z.string().trim().max(8).optional().nullable(),
  description: optionalText,
});

workspaceRouter.get("/salary-grades", ...structureRead, async (req: AuthedRequest, res) => {
  const rows = await prisma.salaryGrade.findMany({
    where: { organizationId: req.organizationId },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  res.json({ success: true, data: rows });
});

workspaceRouter.post("/salary-grades", ...structureAdmin, async (req: AuthedRequest, res) => {
  const parsed = gradeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid salary level.",
    });
    return;
  }
  const count = await prisma.salaryGrade.count({ where: { organizationId: req.organizationId } });
  const row = await prisma.salaryGrade.create({
    data: {
      organizationId: req.organizationId!,
      name: parsed.data.name,
      code: parsed.data.code || null,
      minAmount: parsed.data.minAmount ?? null,
      maxAmount: parsed.data.maxAmount ?? null,
      currency: parsed.data.currency || null,
      description: parsed.data.description || null,
      sortOrder: count,
    },
  });
  res.status(201).json({ success: true, message: "Salary level added.", data: row });
});

workspaceRouter.patch("/salary-grades/:id", ...structureAdmin, async (req: AuthedRequest, res) => {
  const parsed = gradeSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid salary level." });
    return;
  }
  const row = await prisma.salaryGrade.updateMany({
    where: { id: String(req.params.id), organizationId: req.organizationId },
    data: parsed.data,
  });
  if (!row.count) {
    res.status(404).json({ success: false, message: "Salary level not found." });
    return;
  }
  res.json({ success: true, message: "Salary level updated." });
});

workspaceRouter.delete("/salary-grades/:id", ...structureAdmin, async (req: AuthedRequest, res) => {
  await prisma.salaryGrade.deleteMany({
    where: { id: String(req.params.id), organizationId: req.organizationId },
  });
  res.json({ success: true, message: "Salary level removed." });
});

const titleSchema = z.object({
  name: z.string().trim().min(2),
  departmentId: z.string().optional().nullable(),
  salaryGradeId: z.string().optional().nullable(),
  description: optionalText,
});

workspaceRouter.get("/designations", ...structureRead, async (req: AuthedRequest, res) => {
  const rows = await prisma.designation.findMany({
    where: { organizationId: req.organizationId },
    include: { department: true, salaryGrade: true },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows });
});

workspaceRouter.post("/designations", ...structureAdmin, async (req: AuthedRequest, res) => {
  const parsed = titleSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid job title." });
    return;
  }
  const structure = await resolveOrgStructureIds(prisma, req.organizationId!, parsed.data);
  if (!structure.ok) {
    res.status(400).json({ success: false, message: structure.message });
    return;
  }
  const row = await prisma.designation.create({
    data: {
      organizationId: req.organizationId!,
      name: parsed.data.name,
      departmentId: structure.departmentId || null,
      salaryGradeId: structure.salaryGradeId || null,
      description: parsed.data.description || null,
    },
    include: { department: true, salaryGrade: true },
  });
  res.status(201).json({ success: true, message: "Job title added.", data: row });
});

workspaceRouter.patch("/designations/:id", ...structureAdmin, async (req: AuthedRequest, res) => {
  const parsed = titleSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid job title." });
    return;
  }
  const existing = await prisma.designation.findFirst({
    where: { id: String(req.params.id), organizationId: req.organizationId },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Job title not found." });
    return;
  }
  const structure = await resolveOrgStructureIds(prisma, req.organizationId!, parsed.data);
  if (!structure.ok) {
    res.status(400).json({ success: false, message: structure.message });
    return;
  }
  const row = await prisma.designation.update({
    where: { id: existing.id },
    data: {
      ...parsed.data,
      departmentId: parsed.data.departmentId !== undefined ? structure.departmentId : undefined,
      salaryGradeId: parsed.data.salaryGradeId !== undefined ? structure.salaryGradeId : undefined,
    },
    include: { department: true, salaryGrade: true },
  });
  res.json({ success: true, message: "Job title updated.", data: row });
});

workspaceRouter.delete("/designations/:id", ...structureAdmin, async (req: AuthedRequest, res) => {
  await prisma.designation.deleteMany({
    where: { id: String(req.params.id), organizationId: req.organizationId },
  });
  res.json({ success: true, message: "Job title removed." });
});

export default workspaceRouter;
