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
  let employees = 0;
  let jobRoles = 0;
  let entitiesInUse = 0;
  for (const replica of replicas) {
    const dependencies = await countDepartmentDependencies(tx, replica.organizationId, replica.id);
    if (dependencies.total > 0) {
      entitiesInUse += 1;
      employees += dependencies.employees;
      jobRoles += dependencies.jobRoles;
    }
  }
  if (employees + jobRoles > 0) {
    const parts: string[] = [];
    if (employees > 0) {
      parts.push(`${employees} employee${employees === 1 ? "" : "s"}`);
    }
    if (jobRoles > 0) {
      parts.push(`${jobRoles} job title${jobRoles === 1 ? "" : "s"}`);
    }
    const entityNote =
      entitiesInUse > 0 ? ` across ${entitiesInUse} entit${entitiesInUse === 1 ? "y" : "ies"}` : "";
    return {
      ok: false as const,
      message: `Cannot delete: this department is linked to ${parts.join(" and ")}${entityNote}. Reassign those records first.`,
      dependencies: {
        employees,
        jobRoles,
        total: employees + jobRoles,
        entities: entitiesInUse,
      },
    };
  }
  await tx.department.deleteMany({ where: { instanceDepartmentId } });
  await tx.instanceDepartment.delete({ where: { id: instanceDepartmentId } });
  return { ok: true as const };
};

export const listOrganizationsForProvision = (tx: Db) =>
  tx.organization.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } });
