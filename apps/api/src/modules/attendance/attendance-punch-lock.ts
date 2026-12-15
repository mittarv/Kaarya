import type { Prisma } from "../../lib/prisma.js";

/** Serialize live punches even before an attendance record exists for the day. */
export const lockAttendanceMembership = (
  tx: Prisma.TransactionClient,
  organizationId: string,
  membershipId: string,
) => tx.$queryRaw`
  SELECT id FROM hrms_ce_memberships
  WHERE organizationId = ${organizationId} AND id = ${membershipId}
  FOR UPDATE
`;
