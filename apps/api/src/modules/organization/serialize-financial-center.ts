type OwnerRow = {
  id: string;
  user: { firstName: string | null; lastName: string | null; email: string };
} | null;

const ownerName = (owner: OwnerRow) => {
  if (!owner) return null;
  const name = [owner.user.firstName, owner.user.lastName].filter(Boolean).join(" ").trim();
  return name || owner.user.email;
};

export const serializeCostCenter = (
  row: {
    id: string;
    name: string;
    code: string;
    budgetAmount: number | null;
    status: string;
    ownerMembershipId: string | null;
    owner?: OwnerRow;
    createdAt: Date;
    updatedAt: Date;
  },
  extra?: { assignedEmployees?: number },
) => ({
  id: row.id,
  name: row.name,
  code: row.code,
  budgetAmount: row.budgetAmount,
  status: row.status,
  ownerMembershipId: row.ownerMembershipId,
  owner: row.owner
    ? {
        membershipId: row.owner.id,
        name: ownerName(row.owner),
        email: row.owner.user.email,
      }
    : null,
  assignedEmployees: extra?.assignedEmployees,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export const serializeRevenueCenter = (
  row: {
    id: string;
    name: string;
    code: string;
    status: string;
    ownerMembershipId: string | null;
    owner?: OwnerRow;
    createdAt: Date;
    updatedAt: Date;
  },
  extra?: { assignedEmployees?: number },
) => ({
  id: row.id,
  name: row.name,
  code: row.code,
  status: row.status,
  ownerMembershipId: row.ownerMembershipId,
  owner: row.owner
    ? {
        membershipId: row.owner.id,
        name: ownerName(row.owner),
        email: row.owner.user.email,
      }
    : null,
  assignedEmployees: extra?.assignedEmployees,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});
