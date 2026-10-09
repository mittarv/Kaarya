import { Router } from "express";
import { env } from "../../config/env.js";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { getOrgSetupProgress } from "../../lib/org-setup-progress.js";
import { isInstanceGoogleConfigured } from "../../lib/google-oauth-config.js";
import { employedMembershipFilter } from "../../lib/membership-employment.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";

const dashboardRouter = Router();
const dashboardView = [requireAuth, requirePermission("dashboard.view")] as const;

const startOfUtcDay = (now = new Date()) => {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return start;
};

const has = (granted: Set<string>, permission: string) => granted.has(permission);

/** Same scope resolution as `/api/org/approvals/pending` so Overview counts match that queue. */
const membershipIdsForApprovalScope = async (
  req: AuthedRequest,
  permission: "leave.approve" | "attendance.approve",
) => {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) return [] as string[];

  const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
  const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
  if (!filter) {
    return null as string[] | null;
  }
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, ...filter },
    select: { id: true },
  });
  return rows.map((row) => row.id);
};

/** Leave / comp-off list semantics: null = org-wide; array (incl. empty) = membership filter. */
const pendingMembershipFilter = (membershipIds: string[] | null) =>
  membershipIds ? { membershipId: { in: membershipIds } } : {};

/** Regularization list semantics: null = org-wide; empty array = match nothing. */
const pendingRegMembershipFilter = (membershipIds: string[] | null) =>
  membershipIds === null
    ? {}
    : membershipIds.length
      ? { membershipId: { in: membershipIds } }
      : { membershipId: { in: [] as string[] } };

const activitySummary = (row: {
  actorName: string;
  action: string;
  resourceType: string;
}): string => {
  const action = row.action.replace(/[._]/g, " ").trim();
  return `${row.actorName} ${action} (${row.resourceType})`.replace(/\s+/g, " ").trim();
};

dashboardRouter.get("/overview", ...dashboardView, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const granted = new Set(req.permissions ?? []);
  const todayStart = startOfUtcDay();

  const canUsers = has(granted, "people.read");
  const canPendingAdmin =
    has(granted, "company.manage") ||
    has(granted, "roles.manage") ||
    has(granted, "settings.manage");
  const canActivity =
    has(granted, "company.manage") ||
    has(granted, "roles.manage") ||
    has(granted, "structure.manage") ||
    has(granted, "structure.view") ||
    has(granted, "people.edit");
  const canAccessRequests = has(granted, "roles.manage");
  const canIntegrations = has(granted, "tools.manage") || has(granted, "company.manage");
  const canApproveLeave = has(granted, "leave.approve");
  const canApproveAttendance = has(granted, "attendance.approve");
  const canApprovals = canApproveLeave || canApproveAttendance;

  let employedWhere: Prisma.MembershipWhereInput = {
    organizationId,
    ...employedMembershipFilter(),
  };
  if (canUsers && req.membershipId && req.user) {
    const viewer = await prisma.membership.findFirst({
      where: { id: req.membershipId, organizationId },
      select: {
        id: true,
        userId: true,
        departmentId: true,
        roleSlug: true,
        designationId: true,
      },
    });
    if (viewer) {
      const scope = await resolvePermissionScope(
        organizationId,
        { roleSlug: viewer.roleSlug, designationId: viewer.designationId },
        "people.read",
      );
      const scopeFilter = await directoryScopeFilter(organizationId, scope, {
        membershipId: viewer.id,
        departmentId: viewer.departmentId,
        userId: viewer.userId,
      });
      employedWhere = {
        organizationId,
        ...employedMembershipFilter(),
        ...scopeFilter,
      };
    }
  }

  const [leaveScopeIds, attendanceScopeIds] = canApprovals
    ? await Promise.all([
        canApproveLeave ? membershipIdsForApprovalScope(req, "leave.approve") : Promise.resolve([]),
        canApproveAttendance
          ? membershipIdsForApprovalScope(req, "attendance.approve")
          : Promise.resolve([]),
      ])
    : [[], []];

  const [
    org,
    membershipCounts,
    addedThisMonth,
    todayActivityCount,
    latestActivity,
    googleSecretReady,
    smtpReady,
    pendingLeaves,
    pendingRegs,
    pendingCompOff,
  ] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        onboardingComplete: true,
        googleLoginEnabled: true,
        googleClientId: true,
      },
    }),
    canUsers
      ? prisma.membership.groupBy({
          by: ["employmentStatus"],
          where: employedWhere,
          _count: { _all: true },
        })
      : Promise.resolve([] as Array<{ employmentStatus: string; _count: { _all: number } }>),
    canUsers
      ? prisma.membership.count({
          where: {
            ...employedWhere,
            createdAt: {
              gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
            },
          },
        })
      : Promise.resolve(0),
    canActivity
      ? prisma.auditLog.count({
          where: { organizationId, createdAt: { gte: todayStart } },
        })
      : Promise.resolve(0),
    canActivity
      ? prisma.auditLog.findFirst({
          where: { organizationId },
          orderBy: { createdAt: "desc" },
          select: {
            action: true,
            actorName: true,
            resourceType: true,
            createdAt: true,
          },
        })
      : Promise.resolve(null),
    canIntegrations
      ? prisma.organization.count({
          where: { id: organizationId, googleClientSecret: { not: null } },
        })
      : Promise.resolve(0),
    canIntegrations
      ? prisma.smtpSettings.count({
          where: {
            id: 1,
            host: { not: "" },
            username: { not: "" },
            password: { not: "" },
          },
        })
      : Promise.resolve(0),
    canApproveLeave
      ? prisma.leaveRequest.count({
          where: {
            organizationId,
            status: "pending",
            ...pendingMembershipFilter(leaveScopeIds),
          },
        })
      : Promise.resolve(0),
    canApproveAttendance
      ? prisma.attendanceRegularizationRequest.count({
          where: {
            organizationId,
            status: "pending",
            ...pendingRegMembershipFilter(attendanceScopeIds),
          },
        })
      : Promise.resolve(0),
    canApproveLeave
      ? prisma.compOffRequest.count({
          where: {
            organizationId,
            status: "pending",
            ...pendingMembershipFilter(leaveScopeIds),
          },
        })
      : Promise.resolve(0),
  ]);

  const pendingApprovalsCount = pendingLeaves + pendingRegs + pendingCompOff;

  let active = 0;
  let onLeave = 0;
  let deactivated = 0;
  for (const row of membershipCounts) {
    const count = row._count._all;
    const status = String(row.employmentStatus).toLowerCase();
    if (status === "active") {
      active += count;
    } else if (status === "on_leave") {
      onLeave += count;
    } else if (status === "exited") {
      deactivated += count;
    }
  }
  const totalUsers = active + onLeave;

  const setupProgress = await getOrgSetupProgress(organizationId);
  const incompleteSetupSteps =
    setupProgress?.steps
      .filter((step) => !step.complete)
      .map((step) => ({
        label: step.title,
        count: 1,
        href: step.href,
      })) ?? [];
  const setupPendingCount = incompleteSetupSteps.length;

  const integrationItems: Array<{
    id: string;
    name: string;
    status: "CONNECTED" | "ACTION_REQUIRED" | "DISCONNECTED";
    href: string;
  }> = [];

  if (canIntegrations) {
    const instanceGoogleConfigured = await isInstanceGoogleConfigured();
    if (org?.googleLoginEnabled) {
      const orgGoogleReady =
        Boolean(org.googleClientId && googleSecretReady > 0) || instanceGoogleConfigured;
      integrationItems.push({
        id: "google",
        name: "Google Workspace",
        status: orgGoogleReady ? "CONNECTED" : "ACTION_REQUIRED",
        href: "/app/company",
      });
    } else {
      integrationItems.push({
        id: "google",
        name: "Google Workspace",
        status: "DISCONNECTED",
        href: "/app/company",
      });
    }

    const envSmtpReady = Boolean(env.smtp.user && env.smtp.pass && env.smtp.host);
    const dbSmtpReady = smtpReady > 0;
    integrationItems.push({
      id: "smtp",
      name: "Email (SMTP)",
      status: envSmtpReady || dbSmtpReady ? "CONNECTED" : "DISCONNECTED",
      href: "/app/tools",
    });
  }

  const connected = integrationItems.filter((item) => item.status === "CONNECTED").length;
  const actionRequired = integrationItems.filter(
    (item) => item.status === "ACTION_REQUIRED",
  ).length;
  const disconnected = integrationItems.filter((item) => item.status === "DISCONNECTED").length;

  res.json({
    success: true,
    data: {
      greetingName:
        `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
        req.user?.email ||
        "Admin",
      cards: {
        totalUsers: canUsers
          ? {
              available: true,
              total: totalUsers,
              active,
              inactive: onLeave,
              deactivated,
              addedThisMonth,
              href: "/app/people",
            }
          : { available: false },
        activityLogs: canActivity
          ? {
              available: true,
              todayCount: todayActivityCount,
              latest: latestActivity
                ? {
                    summary: activitySummary(latestActivity),
                    performedBy: latestActivity.actorName,
                    action: latestActivity.action,
                    timestamp: latestActivity.createdAt.toISOString(),
                  }
                : null,
              href: "/app/audit",
            }
          : { available: false },
        systemUpdates: {
          available: true,
          latest: null,
          href: "/app/overview",
        },
        pendingApprovals: canApprovals
          ? {
              available: true,
              count: pendingApprovalsCount,
              href: "/app/approvals",
            }
          : { available: false },
        pendingActions: canPendingAdmin
          ? {
              available: true as const,
              count: setupPendingCount,
              breakdown: incompleteSetupSteps,
              href: "/app/overview",
              setupComplete: setupProgress.complete,
            }
          : { available: false as const },
        pendingAccessRequests: canAccessRequests
          ? {
              available: true,
              count: 0,
              href: "/app/access",
            }
          : { available: false },
        integrations: canIntegrations
          ? {
              available: true,
              connected,
              actionRequired,
              disconnected,
              items: integrationItems,
              href: "/app/tools",
            }
          : { available: false },
      },
    },
  });
});

export default dashboardRouter;
