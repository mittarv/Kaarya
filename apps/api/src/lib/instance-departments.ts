import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";
import { countDepartmentDependencies } from "./org-dependencies.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const provisionInstanceDepartmentsForOrganization = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  actorUserId?: string | null,
) => {
  const catalog = await tx.instanceDepartment.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, nameKey: true, status: true },
  });
  if (!catalog.length) {
    return;
  }

  const existing = await tx.department.findMany({
    where: { organizationId, instanceDepartmentId: { not: null } },
    select: { instanceDepartmentId: true },
  });
  const alreadyProvisioned = new Set(
    existing.map((row) => row.instanceDepartmentId).filter((id): id is string => Boolean(id)),
  );
  const toCreate = catalog.filter((row) => !alreadyProvisioned.has(row.id));
  if (!toCreate.length) {
    return;
  }

  await tx.department.createMany({
    data: toCreate.map((row) => ({
      organizationId,
      instanceDepartmentId: row.id,
      name: row.name,
      nameKey: row.nameKey,
      status: row.status,
      createdByUserId: actorUserId ?? null,
      updatedByUserId: actorUserId ?? null,
    })),
  });
};

export const syncReplicasForInstanceDepartment = async (
  tx: Prisma.TransactionClient,
  instanceDepartmentId: string,
  data: { name: string; nameKey: string; status?: string },
  actorUserId?: string | null,
) => {
  await tx.department.updateMany({
    where: { instanceDepartmentId },
    data: {
      name: data.name,
      nameKey: data.nameKey,
      ...(data.status !== undefined ? { status: data.status } : {}),
      updatedByUserId: actorUserId ?? null,
    },
  });
};

export const deleteInstanceDepartmentIfAllowed = async (
  tx: Prisma.TransactionClient,
  instanceDepartmentId: string,
) => {
  const replicas = await tx.department.findMany({
    where: { instanceDepartmentId },
    select: { id: true, organizationId: true },
  });
  for (const replica of replicas) {
    const dependencies = await countDepartmentDependencies(tx, replica.organizationId, replica.id);
    if (dependencies.total > 0) {
      return {
        ok: false as const,
        message:
          "This department is linked to people or job titles in one or more entities. Reassign those records before deleting.",
        dependencies,
      };
    }
  }
  await tx.department.deleteMany({ where: { instanceDepartmentId } });
  await tx.instanceDepartment.delete({ where: { id: instanceDepartmentId } });
  return { ok: true as const };
};

export const listOrganizationsForProvision = (tx: Db) =>
  tx.organization.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } });
