import { prisma } from "../../lib/prisma.js";
import { openAssignmentWhere, toDateOnly, todayIsoDate } from "./centers.shared.js";
import { serializeCenterAssignmentSummary } from "./serialize-centers.js";

export const loadCurrentMemberCenters = async (organizationId: string, membershipId: string) => {
  const asOf = toDateOnly(todayIsoDate());
  const currentWhere = { organizationId, membershipId, ...openAssignmentWhere(asOf) };

  const [openCost, openRevenue] = await Promise.all([
    prisma.membershipCostCenterAssignment.findFirst({
      where: currentWhere,
      include: {
        costCenter: { select: { id: true, name: true, code: true, status: true } },
      },
      orderBy: { effectiveFrom: "desc" },
    }),
    prisma.membershipRevenueCenterAssignment.findFirst({
      where: currentWhere,
      include: {
        revenueCenter: { select: { id: true, name: true, code: true, status: true } },
      },
      orderBy: { effectiveFrom: "desc" },
    }),
  ]);

  return {
    currentCostCenter: openCost
      ? serializeCenterAssignmentSummary({
          id: openCost.id,
          effectiveFrom: openCost.effectiveFrom,
          effectiveTo: openCost.effectiveTo,
          center: openCost.costCenter,
        })
      : null,
    currentRevenueCenter: openRevenue
      ? serializeCenterAssignmentSummary({
          id: openRevenue.id,
          effectiveFrom: openRevenue.effectiveFrom,
          effectiveTo: openRevenue.effectiveTo,
          center: openRevenue.revenueCenter,
        })
      : null,
  };
};
