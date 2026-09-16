import { normalizeNameKey } from "./names.js";
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

const utcDateOnly = (value: Date) =>
  new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));

const parseEffectiveFrom = (iso?: string | null) => {
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(Date.UTC(y!, m! - 1, d!));
  }
  return utcDateOnly(new Date());
};

const dayBefore = (date: Date) => {
  const copy = new Date(date.getTime());
  copy.setUTCDate(copy.getUTCDate() - 1);
  return copy;
};

export const countOpenCostCenterAssignments = async (
  db: Db,
  organizationId: string,
  costCenterId: string,
) =>
  db.membershipCostCenterAssignment.count({
    where: { organizationId, costCenterId, effectiveTo: null },
  });

export const countOpenRevenueCenterAssignments = async (
  db: Db,
  organizationId: string,
  revenueCenterId: string,
) =>
  db.membershipRevenueCenterAssignment.count({
    where: { organizationId, revenueCenterId, effectiveTo: null },
  });

export const loadCurrentCenterAssignments = async (membershipId: string) => {
  const [cost, revenue] = await Promise.all([
    prisma.membershipCostCenterAssignment.findFirst({
      where: { membershipId, effectiveTo: null },
      include: { costCenter: { select: { id: true, name: true, code: true, status: true } } },
      orderBy: { effectiveFrom: "desc" },
    }),
    prisma.membershipRevenueCenterAssignment.findFirst({
      where: { membershipId, effectiveTo: null },
      include: { revenueCenter: { select: { id: true, name: true, code: true, status: true } } },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);
  return {
    costCenterId: cost?.costCenterId ?? null,
    costCenter: cost?.costCenter ?? null,
    revenueCenterId: revenue?.revenueCenterId ?? null,
    revenueCenter: revenue?.revenueCenter ?? null,
  };
};

export const applyCostCenterAssignment = async (
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    membershipId: string;
    costCenterId: string | null;
    actorUserId?: string;
    effectiveFrom?: string | null;
  },
) => {
  const effectiveFrom = parseEffectiveFrom(input.effectiveFrom);
  const open = await tx.membershipCostCenterAssignment.findFirst({
    where: { membershipId: input.membershipId, effectiveTo: null },
    orderBy: { effectiveFrom: "desc" },
  });

  if (input.costCenterId === null) {
    if (open) {
      await tx.membershipCostCenterAssignment.update({
        where: { id: open.id },
        data: { effectiveTo: effectiveFrom },
      });
    }
    return;
  }

  const center = await tx.costCenter.findFirst({
    where: {
      id: input.costCenterId,
      organizationId: input.organizationId,
      status: "active",
    },
    select: { id: true },
  });
  if (!center) {
    throw new Error("Select an active cost center.");
  }

  if (open?.costCenterId === input.costCenterId) {
    return;
  }

  if (open) {
    const closeOn = dayBefore(effectiveFrom);
    await tx.membershipCostCenterAssignment.update({
      where: { id: open.id },
      data: {
        effectiveTo: closeOn >= open.effectiveFrom ? closeOn : open.effectiveFrom,
      },
    });
  }

  await tx.membershipCostCenterAssignment.create({
    data: {
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      costCenterId: input.costCenterId,
      effectiveFrom,
      effectiveTo: null,
      createdByUserId: input.actorUserId ?? null,
    },
  });
};

export const applyRevenueCenterAssignment = async (
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    membershipId: string;
    revenueCenterId: string | null;
    actorUserId?: string;
    effectiveFrom?: string | null;
  },
) => {
  const effectiveFrom = parseEffectiveFrom(input.effectiveFrom);
  const open = await tx.membershipRevenueCenterAssignment.findFirst({
    where: { membershipId: input.membershipId, effectiveTo: null },
    orderBy: { effectiveFrom: "desc" },
  });

  if (input.revenueCenterId === null) {
    if (open) {
      await tx.membershipRevenueCenterAssignment.update({
        where: { id: open.id },
        data: { effectiveTo: effectiveFrom },
      });
    }
    return;
  }

  const center = await tx.revenueCenter.findFirst({
    where: {
      id: input.revenueCenterId,
      organizationId: input.organizationId,
      status: "active",
    },
    select: { id: true },
  });
  if (!center) {
    throw new Error("Select an active revenue center.");
  }

  if (open?.revenueCenterId === input.revenueCenterId) {
    return;
  }

  if (open) {
    const closeOn = dayBefore(effectiveFrom);
    await tx.membershipRevenueCenterAssignment.update({
      where: { id: open.id },
      data: {
        effectiveTo: closeOn >= open.effectiveFrom ? closeOn : open.effectiveFrom,
      },
    });
  }

  await tx.membershipRevenueCenterAssignment.create({
    data: {
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      revenueCenterId: input.revenueCenterId,
      effectiveFrom,
      effectiveTo: null,
      createdByUserId: input.actorUserId ?? null,
    },
  });
};

export const centerCodeKey = (code: string) => normalizeNameKey(code.trim());
