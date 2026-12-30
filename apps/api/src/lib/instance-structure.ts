import { seedJobRolePermissions } from "./job-role-access.js";
import { jobRoleParentKey, normalizeNameKey } from "./names.js";
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";
import { listOrganizationsForProvision } from "./instance-departments.js";

type Db = Prisma.TransactionClient | typeof prisma;

const orgs = (tx: Db) => listOrganizationsForProvision(tx);

export const provisionInstanceStructureForOrganization = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  actorUserId?: string | null,
) => {
  await provisionJobTitles(tx, organizationId, actorUserId);
  await provisionLevels(tx, organizationId);
  await provisionEmployeeTypes(tx, organizationId);
  await provisionCostCenters(tx, organizationId);
  await provisionRevenueCenters(tx, organizationId);
  await provisionBusinessUnits(tx, organizationId, actorUserId);
};

export const provisionJobTitles = async (
  tx: Db,
  organizationId: string | null,
  actorUserId?: string | null,
  instanceJobTitleId?: string | null,
) => {
  const titles = await tx.instanceJobTitle.findMany({
    where: instanceJobTitleId ? { id: instanceJobTitleId } : undefined,
    select: {
      id: true,
      name: true,
      nameKey: true,
      description: true,
      status: true,
      instanceDepartmentId: true,
    },
  });
  if (!titles.length) return;

  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  if (!organizations.length) return;
  const orgIds = organizations.map((o) => o.id);

  for (const title of titles) {
    const departments = await tx.department.findMany({
      where: {
        organizationId: { in: orgIds },
        instanceDepartmentId: title.instanceDepartmentId,
      },
      select: { id: true, organizationId: true },
    });
    if (!departments.length) continue;
    const departmentByOrgId = new Map(departments.map((d) => [d.organizationId, d]));

    const linked = await tx.designation.findMany({
      where: {
        organizationId: { in: orgIds },
        instanceJobTitleId: title.id,
        deletedAt: null,
      },
      select: { id: true, organizationId: true, departmentId: true },
    });
    const linkedOrgIds = new Set<string>();

    for (const row of linked) {
      linkedOrgIds.add(row.organizationId);
      const targetDept = departmentByOrgId.get(row.organizationId);
      if (!targetDept) continue;
      const parentKey = jobRoleParentKey(targetDept.id);
      await tx.designation.update({
        where: { id: row.id },
        data: {
          name: title.name,
          nameKey: title.nameKey,
          description: title.description,
          isActive: title.status === "active",
          departmentId: targetDept.id,
          parentKey,
          updatedByUserId: actorUserId ?? null,
        },
      });
    }

    const unlinkedDepts = departments.filter((d) => !linkedOrgIds.has(d.organizationId));
    if (!unlinkedDepts.length) continue;

    const unlinkedDeptIds = unlinkedDepts.map((d) => d.id);
    const named = await tx.designation.findMany({
      where: {
        departmentId: { in: unlinkedDeptIds },
        nameKey: title.nameKey,
        deletedAt: null,
      },
      select: { id: true, organizationId: true },
    });
    const namedOrgIds = new Set<string>();
    for (const row of named) {
      namedOrgIds.add(row.organizationId);
      await tx.designation.update({
        where: { id: row.id },
        data: {
          instanceJobTitleId: title.id,
          description: title.description,
          updatedByUserId: actorUserId ?? null,
        },
      });
    }

    const toCreateDepts = unlinkedDepts.filter((d) => !namedOrgIds.has(d.organizationId));
    for (const dept of toCreateDepts) {
      const parentKey = jobRoleParentKey(dept.id);
      const created = await tx.designation.create({
        data: {
          organizationId: dept.organizationId,
          instanceJobTitleId: title.id,
          departmentId: dept.id,
          name: title.name,
          nameKey: title.nameKey,
          parentKey,
          description: title.description,
          isActive: title.status === "active",
          createdByUserId: actorUserId ?? null,
          updatedByUserId: actorUserId ?? null,
        },
      });
      await seedJobRolePermissions(tx, created.id);
    }
  }
};

export const provisionLevels = async (
  tx: Db,
  organizationId: string | null,
  instanceLevelId?: string | null,
) => {
  const levels = await tx.instanceLevel.findMany({
    where: instanceLevelId ? { id: instanceLevelId } : undefined,
  });
  if (!levels.length) return;
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  if (!organizations.length) return;
  const orgIds = organizations.map((o) => o.id);

  for (const level of levels) {
    const data = {
      name: level.name,
      nameKey: level.nameKey,
      code: level.code,
      codeKey: level.codeKey,
      sortOrder: level.sortOrder,
      description: level.description,
      status: level.status,
    };
    const linked = await tx.salaryGrade.findMany({
      where: { organizationId: { in: orgIds }, instanceLevelId: level.id },
      select: { id: true, organizationId: true },
    });
    const linkedOrgIds = new Set(linked.map((r) => r.organizationId));
    if (linked.length > 0) {
      await tx.salaryGrade.updateMany({
        where: { id: { in: linked.map((r) => r.id) } },
        data,
      });
    }
    const remainingOrgIds = orgIds.filter((id) => !linkedOrgIds.has(id));
    if (!remainingOrgIds.length) continue;

    const named = await tx.salaryGrade.findMany({
      where: { organizationId: { in: remainingOrgIds }, nameKey: level.nameKey },
      select: { id: true, organizationId: true },
    });
    const namedOrgIds = new Set(named.map((r) => r.organizationId));
    if (named.length > 0) {
      await tx.salaryGrade.updateMany({
        where: { id: { in: named.map((r) => r.id) } },
        data: { ...data, instanceLevelId: level.id },
      });
    }
    const toCreateOrgIds = remainingOrgIds.filter((id) => !namedOrgIds.has(id));
    if (toCreateOrgIds.length > 0) {
      await tx.salaryGrade.createMany({
        data: toCreateOrgIds.map((orgId) => ({
          organizationId: orgId,
          instanceLevelId: level.id,
          ...data,
        })),
      });
    }
  }
};

export const provisionEmployeeTypes = async (
  tx: Db,
  organizationId: string | null,
  instanceEmployeeTypeId?: string | null,
) => {
  const types = await tx.instanceEmployeeType.findMany({
    where: instanceEmployeeTypeId ? { id: instanceEmployeeTypeId } : undefined,
  });
  if (!types.length) return;
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  if (!organizations.length) return;
  const orgIds = organizations.map((o) => o.id);

  for (const type of types) {
    const data = {
      name: type.name,
      code: type.code,
      description: type.description,
      isDefault: type.isDefault,
    };
    const linked = await tx.employeeType.findMany({
      where: { organizationId: { in: orgIds }, instanceEmployeeTypeId: type.id },
      select: { id: true, organizationId: true },
    });
    const linkedOrgIds = new Set(linked.map((r) => r.organizationId));
    if (linked.length > 0) {
      await tx.employeeType.updateMany({
        where: { id: { in: linked.map((r) => r.id) } },
        data,
      });
    }
    const remainingOrgIds = orgIds.filter((id) => !linkedOrgIds.has(id));
    if (!remainingOrgIds.length) continue;

    const named = await tx.employeeType.findMany({
      where: { organizationId: { in: remainingOrgIds }, name: type.name },
      select: { id: true, organizationId: true },
    });
    const namedOrgIds = new Set(named.map((r) => r.organizationId));
    if (named.length > 0) {
      await tx.employeeType.updateMany({
        where: { id: { in: named.map((r) => r.id) } },
        data: { ...data, instanceEmployeeTypeId: type.id },
      });
    }
    const toCreateOrgIds = remainingOrgIds.filter((id) => !namedOrgIds.has(id));
    if (toCreateOrgIds.length > 0) {
      await tx.employeeType.createMany({
        data: toCreateOrgIds.map((orgId) => ({
          organizationId: orgId,
          instanceEmployeeTypeId: type.id,
          ...data,
        })),
      });
    }
  }
};

export const provisionCostCenters = async (
  tx: Db,
  organizationId: string | null,
  instanceCostCenterId?: string | null,
) => {
  const centers = await tx.instanceCostCenter.findMany({
    where: instanceCostCenterId ? { id: instanceCostCenterId } : undefined,
  });
  if (!centers.length) return;
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  if (!organizations.length) return;
  const orgIds = organizations.map((o) => o.id);

  for (const center of centers) {
    const data = {
      name: center.name,
      nameKey: center.nameKey,
      code: center.code,
      codeKey: center.codeKey,
      status: center.status,
    };
    const linked = await tx.costCenter.findMany({
      where: { organizationId: { in: orgIds }, instanceCostCenterId: center.id },
      select: { id: true, organizationId: true },
    });
    const linkedOrgIds = new Set(linked.map((r) => r.organizationId));
    if (linked.length > 0) {
      await tx.costCenter.updateMany({
        where: { id: { in: linked.map((r) => r.id) } },
        data,
      });
    }
    const remainingOrgIds = orgIds.filter((id) => !linkedOrgIds.has(id));
    if (!remainingOrgIds.length) continue;

    const named = await tx.costCenter.findMany({
      where: { organizationId: { in: remainingOrgIds }, nameKey: center.nameKey },
      select: { id: true, organizationId: true },
    });
    const namedOrgIds = new Set(named.map((r) => r.organizationId));
    if (named.length > 0) {
      await tx.costCenter.updateMany({
        where: { id: { in: named.map((r) => r.id) } },
        data: { ...data, instanceCostCenterId: center.id },
      });
    }
    const toCreateOrgIds = remainingOrgIds.filter((id) => !namedOrgIds.has(id));
    if (toCreateOrgIds.length > 0) {
      await tx.costCenter.createMany({
        data: toCreateOrgIds.map((orgId) => ({
          organizationId: orgId,
          instanceCostCenterId: center.id,
          ...data,
        })),
      });
    }
  }
};

export const provisionRevenueCenters = async (
  tx: Db,
  organizationId: string | null,
  instanceRevenueCenterId?: string | null,
) => {
  const centers = await tx.instanceRevenueCenter.findMany({
    where: instanceRevenueCenterId ? { id: instanceRevenueCenterId } : undefined,
  });
  if (!centers.length) return;
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  if (!organizations.length) return;
  const orgIds = organizations.map((o) => o.id);

  for (const center of centers) {
    const data = {
      name: center.name,
      nameKey: center.nameKey,
      code: center.code,
      codeKey: center.codeKey,
      status: center.status,
    };
    const linked = await tx.revenueCenter.findMany({
      where: { organizationId: { in: orgIds }, instanceRevenueCenterId: center.id },
      select: { id: true, organizationId: true },
    });
    const linkedOrgIds = new Set(linked.map((r) => r.organizationId));
    if (linked.length > 0) {
      await tx.revenueCenter.updateMany({
        where: { id: { in: linked.map((r) => r.id) } },
        data,
      });
    }
    const remainingOrgIds = orgIds.filter((id) => !linkedOrgIds.has(id));
    if (!remainingOrgIds.length) continue;

    const named = await tx.revenueCenter.findMany({
      where: { organizationId: { in: remainingOrgIds }, nameKey: center.nameKey },
      select: { id: true, organizationId: true },
    });
    const namedOrgIds = new Set(named.map((r) => r.organizationId));
    if (named.length > 0) {
      await tx.revenueCenter.updateMany({
        where: { id: { in: named.map((r) => r.id) } },
        data: { ...data, instanceRevenueCenterId: center.id },
      });
    }
    const toCreateOrgIds = remainingOrgIds.filter((id) => !namedOrgIds.has(id));
    if (toCreateOrgIds.length > 0) {
      await tx.revenueCenter.createMany({
        data: toCreateOrgIds.map((orgId) => ({
          organizationId: orgId,
          instanceRevenueCenterId: center.id,
          ...data,
        })),
      });
    }
  }
};

export const provisionBusinessUnits = async (
  tx: Db,
  organizationId: string | null,
  actorUserId?: string | null,
  instanceBusinessUnitId?: string | null,
) => {
  const units = await tx.instanceBusinessUnit.findMany({
    where: instanceBusinessUnitId ? { id: instanceBusinessUnitId } : undefined,
  });
  if (!units.length) return;
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  if (!organizations.length) return;
  const orgIds = organizations.map((o) => o.id);

  for (const unit of units) {
    const data = {
      name: unit.name,
      nameKey: unit.nameKey,
      status: unit.status,
      updatedByUserId: actorUserId ?? null,
    };
    const linked = await tx.businessUnit.findMany({
      where: { organizationId: { in: orgIds }, instanceBusinessUnitId: unit.id },
      select: { id: true, organizationId: true },
    });
    const linkedOrgIds = new Set(linked.map((r) => r.organizationId));
    if (linked.length > 0) {
      await tx.businessUnit.updateMany({
        where: { id: { in: linked.map((r) => r.id) } },
        data,
      });
    }
    const remainingOrgIds = orgIds.filter((id) => !linkedOrgIds.has(id));
    if (!remainingOrgIds.length) continue;

    const named = await tx.businessUnit.findMany({
      where: { organizationId: { in: remainingOrgIds }, nameKey: unit.nameKey },
      select: { id: true, organizationId: true },
    });
    const namedOrgIds = new Set(named.map((r) => r.organizationId));
    if (named.length > 0) {
      await tx.businessUnit.updateMany({
        where: { id: { in: named.map((r) => r.id) } },
        data: { ...data, instanceBusinessUnitId: unit.id },
      });
    }
    const toCreateOrgIds = remainingOrgIds.filter((id) => !namedOrgIds.has(id));
    if (toCreateOrgIds.length > 0) {
      await tx.businessUnit.createMany({
        data: toCreateOrgIds.map((orgId) => ({
          organizationId: orgId,
          instanceBusinessUnitId: unit.id,
          name: unit.name,
          nameKey: unit.nameKey,
          status: unit.status,
          createdByUserId: actorUserId ?? null,
          updatedByUserId: actorUserId ?? null,
        })),
      });
    }
  }
};

export const syncJobTitleReplicas = async (
  tx: Db,
  instanceJobTitleId?: string | null,
  actorUserId?: string | null,
) => provisionJobTitles(tx, null, actorUserId, instanceJobTitleId);

export const syncLevelReplicas = async (tx: Db, instanceLevelId?: string | null) =>
  provisionLevels(tx, null, instanceLevelId);

export const syncEmployeeTypeReplicas = async (tx: Db, instanceEmployeeTypeId?: string | null) =>
  provisionEmployeeTypes(tx, null, instanceEmployeeTypeId);

export const syncCostCenterReplicas = async (tx: Db, instanceCostCenterId?: string | null) =>
  provisionCostCenters(tx, null, instanceCostCenterId);

export const syncRevenueCenterReplicas = async (tx: Db, instanceRevenueCenterId?: string | null) =>
  provisionRevenueCenters(tx, null, instanceRevenueCenterId);

export const syncBusinessUnitReplicas = async (
  tx: Db,
  instanceBusinessUnitId?: string | null,
  actorUserId?: string | null,
) => provisionBusinessUnits(tx, null, actorUserId, instanceBusinessUnitId);

export const syncAllStructureReplicas = async (tx: Prisma.TransactionClient) => {
  await provisionJobTitles(tx, null);
  await provisionLevels(tx, null);
  await provisionEmployeeTypes(tx, null);
  await provisionCostCenters(tx, null);
  await provisionRevenueCenters(tx, null);
  await provisionBusinessUnits(tx, null);
};

export const catalogNameKey = (name: string) => normalizeNameKey(name);
