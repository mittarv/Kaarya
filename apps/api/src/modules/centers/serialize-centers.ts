type OwnerRecord = {
  id: string;
  employmentStatus: string;
  designation: { name: string } | null;
  user: { firstName: string; lastName: string; email: string };
};

const personName = (user: OwnerRecord["user"]) =>
  `${user.firstName} ${user.lastName}`.trim() || user.email;

export const serializeCenterOwner = (owner: OwnerRecord | null | undefined) =>
  owner
    ? {
        id: owner.id,
        name: personName(owner.user),
        title: owner.designation?.name ?? null,
        employmentStatus: owner.employmentStatus,
        inactive: owner.employmentStatus === "exited" || owner.employmentStatus === "inactive",
      }
    : null;

type CostCenterRecord = {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  ownerMembershipId: string | null;
  budgetAmount: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  owner?: OwnerRecord | null;
  _count?: { assignments: number };
};

type RevenueCenterRecord = {
  id: string;
  organizationId: string;
  name: string;
  code: string;
  ownerMembershipId: string | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  owner?: OwnerRecord | null;
  _count?: { assignments: number };
};

export const serializeCostCenter = (row: CostCenterRecord) => ({
  id: row.id,
  organizationId: row.organizationId,
  name: row.name,
  code: row.code,
  ownerMembershipId: row.ownerMembershipId,
  owner: serializeCenterOwner(row.owner),
  budgetAmount: row.budgetAmount,
  status: row.status,
  employeesCount: row._count?.assignments ?? 0,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const serializeRevenueCenter = (row: RevenueCenterRecord) => ({
  id: row.id,
  organizationId: row.organizationId,
  name: row.name,
  code: row.code,
  ownerMembershipId: row.ownerMembershipId,
  owner: serializeCenterOwner(row.owner),
  status: row.status,
  employeesCount: row._count?.assignments ?? 0,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const costCenterSnapshot = (row: ReturnType<typeof serializeCostCenter>) => ({
  name: row.name,
  code: row.code,
  ownerMembershipId: row.ownerMembershipId,
  budgetAmount: row.budgetAmount,
  status: row.status,
});

export const revenueCenterSnapshot = (row: ReturnType<typeof serializeRevenueCenter>) => ({
  name: row.name,
  code: row.code,
  ownerMembershipId: row.ownerMembershipId,
  status: row.status,
});

export const serializeCenterAssignmentSummary = (input: {
  id: string;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  center: { id: string; name: string; code: string; status: string };
  changedBy?: string | null;
  changedAt?: string | null;
}) => ({
  id: input.id,
  effectiveFrom: input.effectiveFrom.toISOString().slice(0, 10),
  effectiveTo: input.effectiveTo ? input.effectiveTo.toISOString().slice(0, 10) : null,
  center: input.center,
  changedBy: input.changedBy ?? null,
  changedAt: input.changedAt ?? null,
});
