import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { permissionsForMember } from "../../lib/job-role-access.js";
import { resolveSubjectAudience } from "../../lib/notification-recipients.js";
import {
  directoryScopeFilter,
  memberInDirectoryScope,
  resolvePermissionScope,
} from "../../lib/people-directory-scope.js";
import type { Prisma } from "../../lib/prisma.js";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";

export const REQUEST_REVIEW_PERMISSIONS = [
  "requests.hr.review",
  "requests.finance.review",
] as const;

export type RequestReviewPermission = (typeof REQUEST_REVIEW_PERMISSIONS)[number];

type RequestTypeRouting = { category: string; reviewerPermission?: string | null };

/** HR reviews HR administration, other and HR forms; Finance reviews finance and finance forms. */
export const reviewPermissionFor = (type: RequestTypeRouting): RequestReviewPermission =>
  type.category === "finance" ||
  (type.category === "forms" && type.reviewerPermission === "finance")
    ? "requests.finance.review"
    : "requests.hr.review";

const HR_ROUTED: Prisma.EmployeeRequestTypeWhereInput = {
  OR: [
    { category: { in: ["hr_admin", "other"] } },
    { category: "forms", NOT: { reviewerPermission: "finance" } },
  ],
};

const FINANCE_ROUTED: Prisma.EmployeeRequestTypeWhereInput = {
  OR: [{ category: "finance" }, { category: "forms", reviewerPermission: "finance" }],
};

const ROUTED_TYPES: Record<RequestReviewPermission, Prisma.EmployeeRequestTypeWhereInput> = {
  "requests.hr.review": HR_ROUTED,
  "requests.finance.review": FINANCE_ROUTED,
};

/**
 * Employees a reviewer may act on, per review permission they hold.
 * `null` covers the whole organization; a permission that is absent is not held.
 */
export type ReviewerScopes = Partial<Record<RequestReviewPermission, string[] | null>>;

export type ServiceRequestReviewer = {
  membershipId: string;
  userId: string;
  name: string;
  scopes: ReviewerScopes;
};

export const canReviewServiceRequest = (
  scopes: ReviewerScopes,
  type: RequestTypeRouting,
  subjectMembershipId: string,
) => {
  const allowed = scopes[reviewPermissionFor(type)];
  if (allowed === undefined) return false;
  return allowed === null || allowed.includes(subjectMembershipId);
};

/**
 * Restricts employee requests to those the reviewer can act on. Returns `null` when the
 * reviewer holds no review permission, so callers can short-circuit to an empty result.
 */
export const reviewableRequestsWhere = (
  scopes: ReviewerScopes,
): Prisma.EmployeeRequestWhereInput | null => {
  const branches: Prisma.EmployeeRequestWhereInput[] = [];
  for (const permission of REQUEST_REVIEW_PERMISSIONS) {
    const allowed = scopes[permission];
    if (allowed === undefined) continue;
    branches.push({
      requestType: ROUTED_TYPES[permission],
      ...(allowed === null ? {} : { membershipId: { in: allowed } }),
    });
  }
  return branches.length > 0 ? { OR: branches } : null;
};

export const reviewerScopesFor = async (req: AuthedRequest): Promise<ReviewerScopes> => {
  const scopes: ReviewerScopes = {};
  const held = REQUEST_REVIEW_PERMISSIONS.filter((p) => req.permissions?.includes(p));
  if (held.length === 0) return scopes;
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) return scopes;
  for (const permission of held) {
    const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
    const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
    if (!filter) {
      scopes[permission] = null;
      continue;
    }
    const rows = await prisma.membership.findMany({
      where: { organizationId: req.organizationId!, ...filter },
      select: { id: true },
    });
    scopes[permission] = rows.map((row) => row.id);
  }
  return scopes;
};

export const loadServiceRequestReviewer = async (
  req: AuthedRequest,
): Promise<ServiceRequestReviewer> => ({
  membershipId: req.membershipId ?? "",
  userId: req.user!.id,
  name:
    `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
    req.user?.email ||
    "Reviewer",
  scopes: await reviewerScopesFor(req),
});

/**
 * Whether someone other than the entity admins can review this employee's request.
 * Admins always can, so without a designated reviewer the request is flagged for them.
 */
export const hasDesignatedReviewer = async (
  organizationId: string,
  subjectMembershipId: string,
  type: RequestTypeRouting,
) => {
  const audience = await resolveSubjectAudience(prisma, {
    organizationId,
    subjectMembershipId,
    permissions: [reviewPermissionFor(type)],
    includeManager: false,
    includeDepartmentHead: false,
  });
  return audience.some((recipient) => recipient.reason === "approver");
};

/** Whether another member could review this request: holds the permission and has the employee in scope. */
export const memberCanReviewServiceRequest = async (
  organizationId: string,
  assigneeMembershipId: string,
  type: RequestTypeRouting,
  subject: {
    membershipId: string;
    userId: string;
    departmentId: string | null;
    reportsToMembershipId: string | null;
  },
) => {
  const assignee = await prisma.membership.findFirst({
    where: { id: assigneeMembershipId, organizationId, employmentStatus: { not: "exited" } },
    select: { id: true, userId: true, roleSlug: true, designationId: true, departmentId: true },
  });
  if (!assignee || assignee.id === subject.membershipId) return false;
  const permission = reviewPermissionFor(type);
  const granted = await permissionsForMember(organizationId, {
    roleSlug: assignee.roleSlug,
    designationId: assignee.designationId,
  });
  if (!granted.includes(permission)) return false;
  const viewer = {
    membershipId: assignee.id,
    userId: assignee.userId,
    departmentId: assignee.departmentId,
    roleSlug: assignee.roleSlug,
    designationId: assignee.designationId,
  };
  const scope = await resolvePermissionScope(organizationId, viewer, permission);
  return memberInDirectoryScope(organizationId, scope, viewer, subject);
};
