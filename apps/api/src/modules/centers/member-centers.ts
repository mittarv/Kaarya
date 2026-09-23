import { prisma } from "../../lib/prisma.js";
import { serializeCenterAssignmentSummary } from "./serialize-centers.js";

export const loadCurrentMemberCenters = async (organizationId: string, membershipId: string) => {
  const [openCost, openRevenue] = await Promise.all([
    prisma.membershipCostCenterAssignment.findFirst({
      where: { organizationId, membershipId, effectiveTo: null },
      include: {
        costCenter: { select: { id: true, name: true, code: true, status: true } },
      },
      orderBy: { effectiveFrom: "desc" },
    }),
    prisma.membershipRevenueCenterAssignment.findFirst({
      where: { organizationId, membershipId, effectiveTo: null },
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
