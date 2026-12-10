import { resolvePermissionHolders } from "./notification-recipients.js";
import type { Permission } from "./permissions.js";
import { prisma } from "./prisma.js";

/** A reporting manager acts on their reports' requests, so they must be able to approve them. */
export const REPORTING_MANAGER_PERMISSIONS: Permission[] = ["leave.approve", "attendance.approve"];

export const REPORTING_MANAGER_INELIGIBLE_MESSAGE =
  "Choose a reporting manager whose job title can approve leave or attendance.";

/** Membership ids, in this organization, that may be picked as someone's reporting manager. */
export const eligibleReportingManagerIds = async (organizationId: string) => {
  const holders = await resolvePermissionHolders(prisma, {
    organizationId,
    permissions: REPORTING_MANAGER_PERMISSIONS,
  });
  return new Set(holders.map((holder) => holder.membershipId));
};

export const isEligibleReportingManager = async (organizationId: string, membershipId: string) =>
  (await eligibleReportingManagerIds(organizationId)).has(membershipId);
