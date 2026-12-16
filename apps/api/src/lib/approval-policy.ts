import type { AuthedRequest } from "../middleware/auth.js";
import { countActiveOrgAdmins } from "./employee-offboard.js";
import type { Prisma } from "./prisma.js";

type PolicyDb = Pick<Prisma.TransactionClient, "membership">;

export type RequestSubject = {
  membershipId?: string | null;
  userId?: string | null;
};

/**
 * True only when the authenticated user is a Platform SuperAdmin whose entity access
 * passed the `canEnterEntityAsSuperadmin` (Instance Owner or `uam` panel) gate in `auth.ts`.
 */
export const isEligiblePlatformSuperadmin = (req: AuthedRequest): boolean =>
  Boolean(req.user?.isPlatformSuperadmin && req.platformEntityAccessActive);

/**
 * Determines whether the authenticated caller is the actual owner/subject of a request.
 */
export const isOwnRequest = (req: AuthedRequest, subject: RequestSubject): boolean => {
  if (subject.userId && req.user?.id) {
    return subject.userId === req.user.id;
  }
  if (subject.membershipId && req.membershipId) {
    return subject.membershipId === req.membershipId;
  }
  return false;
};

/**
 * True when an eligible Platform SuperAdmin or a sole active Entity Admin submits a request
 * on their own behalf (never when submitting on behalf of another employee, and never when
 * two or more active Entity Admins exist).
 */
export const shouldAutoApproveSelfRequest = async (
  db: PolicyDb,
  req: AuthedRequest,
  targetMembershipId: string | null | undefined,
): Promise<boolean> => {
  if (!req.membershipId || !targetMembershipId || targetMembershipId !== req.membershipId) {
    return false;
  }
  if (isEligiblePlatformSuperadmin(req)) {
    return true;
  }
  if (req.membershipRole === "org_admin" && req.organizationId) {
    const activeAdmins = await countActiveOrgAdmins(db, req.organizationId);
    return activeAdmins === 1;
  }
  return false;
};

/**
 * Evaluates whether the caller is allowed to approve or reject a request, enforcing:
 * - Eligible Platform SuperAdmins can always process requests in authorized entities.
 * - Non-self requests follow normal workflow permissions.
 * - Sole active Entity Admins (`countActiveOrgAdmins === 1`) may self-approve/reject.
 * - Multi-admin Entity Admins (`>= 2`) and regular employees cannot self-approve/reject.
 */
export const canSelfDecideRequest = async (
  db: PolicyDb,
  req: AuthedRequest,
  subject: RequestSubject,
): Promise<boolean> => {
  if (!isOwnRequest(req, subject)) {
    return true;
  }
  if (isEligiblePlatformSuperadmin(req)) {
    return true;
  }
  if (req.membershipRole === "org_admin" && req.organizationId) {
    const activeAdmins = await countActiveOrgAdmins(db, req.organizationId);
    return activeAdmins === 1;
  }
  return false;
};

/**
 * Whether actionable approval queues should exclude the caller's own pending requests.
 */
export const shouldExcludeOwnFromQueue = async (
  db: PolicyDb,
  req: AuthedRequest,
): Promise<boolean> => {
  if (isEligiblePlatformSuperadmin(req)) {
    return false;
  }
  if (req.membershipRole === "org_admin" && req.organizationId) {
    const activeAdmins = await countActiveOrgAdmins(db, req.organizationId);
    return activeAdmins !== 1;
  }
  return true;
};
