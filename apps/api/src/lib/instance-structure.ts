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
};

const provisionJobTitles = async (
  tx: Db,
  organizationId: string | null,
  actorUserId?: string | null,
) => {
  const titles = await tx.instanceJobTitle.findMany({
    select: {
      id: true,
      name: true,
      nameKey: true,
      description: true,
      status: true,
      instanceDepartmentId: true,
    },
  });
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  for (const title of titles) {
    for (const org of organizations) {
      const department = await tx.department.findFirst({
        where: { organizationId: org.id, instanceDepartmentId: title.instanceDepartmentId },
        select: { id: true },
      });
      if (!department) continue;
      const parentKey = jobRoleParentKey(department.id);
      const linked = await tx.designation.findFirst({
        where: { organizationId: org.id, instanceJobTitleId: title.id, deletedAt: null },
        select: { id: true },
      });
      if (linked) {
        await tx.designation.update({
          where: { id: linked.id },
          data: {
            name: title.name,
            nameKey: title.nameKey,
            description: title.description,
            isActive: title.status === "active",
            departmentId: department.id,
            parentKey,
          },
        });
        continue;
      }
      const named = await tx.designation.findFirst({
        where: { organizationId: org.id, parentKey, nameKey: title.nameKey, deletedAt: null },
        select: { id: true },
      });
      if (named) {
        await tx.designation.update({
          where: { id: named.id },
          data: { instanceJobTitleId: title.id, description: title.description },
        });
        continue;
      }
      const created = await tx.designation.create({
        data: {
          organizationId: org.id,
          instanceJobTitleId: title.id,
          departmentId: department.id,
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

const provisionLevels = async (tx: Db, organizationId: string | null) => {
  const levels = await tx.instanceLevel.findMany();
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  for (const level of levels) {
    for (const org of organizations) {
      const linked = await tx.salaryGrade.findFirst({
        where: { organizationId: org.id, instanceLevelId: level.id },
        select: { id: true },
      });
      const data = {
        name: level.name,
        nameKey: level.nameKey,
        code: level.code,
        codeKey: level.codeKey,
        sortOrder: level.sortOrder,
        description: level.description,
        status: level.status,
      };
      if (linked) {
        await tx.salaryGrade.update({ where: { id: linked.id }, data });
        continue;
      }
      const named = await tx.salaryGrade.findFirst({
        where: { organizationId: org.id, nameKey: level.nameKey },
        select: { id: true },
      });
      if (named) {
        await tx.salaryGrade.update({
          where: { id: named.id },
          data: { ...data, instanceLevelId: level.id },
        });
        continue;
      }
      await tx.salaryGrade.create({
        data: { organizationId: org.id, instanceLevelId: level.id, ...data },
      });
    }
  }
};

const provisionEmployeeTypes = async (tx: Db, organizationId: string | null) => {
  const types = await tx.instanceEmployeeType.findMany();
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  for (const type of types) {
    for (const org of organizations) {
      const linked = await tx.employeeType.findFirst({
        where: { organizationId: org.id, instanceEmployeeTypeId: type.id },
        select: { id: true },
      });
      const data = {
        name: type.name,
        code: type.code,
        description: type.description,
        isDefault: type.isDefault,
      };
      if (linked) {
        await tx.employeeType.update({ where: { id: linked.id }, data });
        continue;
      }
      const named = await tx.employeeType.findFirst({
        where: { organizationId: org.id, name: type.name },
        select: { id: true },
      });
      if (named) {
        await tx.employeeType.update({
          where: { id: named.id },
          data: { ...data, instanceEmployeeTypeId: type.id },
        });
        continue;
      }
      await tx.employeeType.create({
        data: { organizationId: org.id, instanceEmployeeTypeId: type.id, ...data },
      });
    }
  }
};

const provisionCostCenters = async (tx: Db, organizationId: string | null) => {
  const centers = await tx.instanceCostCenter.findMany();
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  for (const center of centers) {
    for (const org of organizations) {
      const linked = await tx.costCenter.findFirst({
        where: { organizationId: org.id, instanceCostCenterId: center.id },
        select: { id: true },
      });
      const data = {
        name: center.name,
        nameKey: center.nameKey,
        code: center.code,
        codeKey: center.codeKey,
        status: center.status,
      };
      if (linked) {
        await tx.costCenter.update({ where: { id: linked.id }, data });
        continue;
      }
      const named = await tx.costCenter.findFirst({
        where: { organizationId: org.id, nameKey: center.nameKey },
        select: { id: true },
      });
      if (named) {
        await tx.costCenter.update({
          where: { id: named.id },
          data: { ...data, instanceCostCenterId: center.id },
        });
        continue;
      }
      await tx.costCenter.create({
        data: { organizationId: org.id, instanceCostCenterId: center.id, ...data },
      });
    }
  }
};

const provisionRevenueCenters = async (tx: Db, organizationId: string | null) => {
  const centers = await tx.instanceRevenueCenter.findMany();
  const organizations = organizationId ? [{ id: organizationId }] : await orgs(tx);
  for (const center of centers) {
    for (const org of organizations) {
      const linked = await tx.revenueCenter.findFirst({
        where: { organizationId: org.id, instanceRevenueCenterId: center.id },
        select: { id: true },
      });
      const data = {
        name: center.name,
        nameKey: center.nameKey,
        code: center.code,
        codeKey: center.codeKey,
        status: center.status,
      };
      if (linked) {
        await tx.revenueCenter.update({ where: { id: linked.id }, data });
        continue;
      }
      const named = await tx.revenueCenter.findFirst({
        where: { organizationId: org.id, nameKey: center.nameKey },
        select: { id: true },
      });
      if (named) {
        await tx.revenueCenter.update({
          where: { id: named.id },
          data: { ...data, instanceRevenueCenterId: center.id },
        });
        continue;
      }
      await tx.revenueCenter.create({
        data: { organizationId: org.id, instanceRevenueCenterId: center.id, ...data },
      });
    }
  }
};

export const syncAllStructureReplicas = async (tx: Prisma.TransactionClient) => {
  await provisionJobTitles(tx, null);
  await provisionLevels(tx, null);
  await provisionEmployeeTypes(tx, null);
  await provisionCostCenters(tx, null);
  await provisionRevenueCenters(tx, null);
};

export const catalogNameKey = (name: string) => normalizeNameKey(name);
