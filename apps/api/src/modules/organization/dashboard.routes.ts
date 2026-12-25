import { Router } from "express";
import { env } from "../../config/env.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import {
  monthStartInTimeZone,
  startOfDayInTimeZone,
  todayInTimeZone,
  toDate,
} from "../../lib/date-only.js";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { pendingVerificationWhere } from "../../lib/employee-documents.js";
import { getOrgSetupProgress } from "../../lib/org-setup-progress.js";
import { googleSignInReady } from "../../lib/google-oauth-config.js";
import { employedMembershipFilter } from "../../lib/membership-employment.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import {
  calculateProfileCompletionPercent,
  PROFILE_COMPLETION_SELECT,
} from "../../lib/profile-completion.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { countReviewableOpenServiceRequests } from "../employees/employee-requests.service.js";
import { moduleEnabled } from "../../middleware/module-enabled.js";
import { parseDraft, roleLabel } from "../employees/provision.js";
import {
  applyPendingProfileOverlay,
  groupPendingChangesByMembership,
} from "../employees/serialize-member.js";
import { REVIEWABLE_STATUSES } from "../payroll/reimbursement-policy.js";
import {
  loadServiceRequestReviewer,
  REQUEST_REVIEW_PERMISSIONS,
} from "../employees/request-review-access.js";
import { overviewPermissionVisibility } from "./dashboard-overview.js";

const dashboardRouter = Router();
const dashboardView = [requireAuth, requirePermission("dashboard.view")] as const;
const DEFAULT_TIMEZONE = "Asia/Kolkata";

const has = (granted: Set<string>, permission: string) => granted.has(permission);

/** Same scope resolution as `/api/org/approvals/pending` so Overview counts match that queue. */
const membershipIdsForApprovalScope = async (
  req: AuthedRequest,
  permission:
    "leave.approve" | "attendance.approve" | "documents.verify" | "reimbursement.claims.review",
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

const personName = (first?: string | null, last?: string | null, fallback = "Employee") =>
  `${first ?? ""} ${last ?? ""}`.trim() || fallback;

const onboardingLabel = (input: {
  kind: "invite" | "member";
  documentsCount: number;
  progress: number;
}) => {
  if (input.kind === "invite") {
    return { label: "Setup in Progress", progress: input.progress };
  }
  if (input.documentsCount === 0 && input.progress >= 60) {
    return { label: "Documents Pending", progress: input.progress };
  }
  return { label: "Profile Incomplete", progress: input.progress };
};

dashboardRouter.get("/overview", ...dashboardView, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const granted = new Set(req.permissions ?? []);
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      timezone: true,
      onboardingComplete: true,
      googleLoginEnabled: true,
      googleClientId: true,
    },
  });
  const timeZone = org?.timezone?.trim() || DEFAULT_TIMEZONE;
  const now = new Date();
  const todayStart = startOfDayInTimeZone(todayInTimeZone(timeZone, now), timeZone);
  const monthStart = monthStartInTimeZone(timeZone, now);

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
  const canReviewDocuments = has(granted, "documents.verify");
  const canReviewServiceRequests =
    has(granted, "requests.hr.review") ||
    has(granted, "requests.finance.review") ||
    has(granted, "people.edit") ||
    has(granted, "requests.types.manage");
  const canReviewReimbursements =
    has(granted, "reimbursement.claims.review") &&
    (await moduleEnabled(organizationId, "reimbursements"));
  const canApprovals =
    canApproveLeave ||
    canApproveAttendance ||
    canReviewDocuments ||
    canReviewServiceRequests ||
    canReviewReimbursements;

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

  const [leaveScopeIds, attendanceScopeIds, documentScopeIds] = canApprovals
    ? await Promise.all([
        canApproveLeave
          ? membershipIdsForApprovalScope(req, "leave.approve")
          : Promise.resolve([] as string[]),
        canApproveAttendance
          ? membershipIdsForApprovalScope(req, "attendance.approve")
          : Promise.resolve([] as string[]),
        canReviewDocuments
          ? membershipIdsForApprovalScope(req, "documents.verify")
          : Promise.resolve([] as string[]),
      ])
    : [[], [], []];

  const [
    membershipCounts,
    addedThisMonth,
    todayActivityCount,
    latestActivity,
    googleSecretReady,
    smtpReady,
    pendingLeaves,
    pendingRegs,
    pendingCompOff,
    pendingDocuments,
    pendingServiceRequests,
    pendingReimbursements,
  ] = await Promise.all([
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
              gte: monthStart.instant,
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
    canReviewDocuments
      ? prisma.employeeDocument.count({
          where: pendingVerificationWhere({
            organizationId,
            membershipIds: documentScopeIds,
            viewerUserId: req.user?.id,
          }),
        })
      : Promise.resolve(0),
    REQUEST_REVIEW_PERMISSIONS.some((permission) => has(granted, permission))
      ? loadServiceRequestReviewer(req).then((reviewer) =>
          countReviewableOpenServiceRequests(organizationId, reviewer),
        )
      : Promise.resolve(0),
    canReviewReimbursements
      ? membershipIdsForApprovalScope(req, "reimbursement.claims.review").then((ids) =>
          prisma.reimbursementClaim.count({
            where: {
              entityId: organizationId,
              status: { in: REVIEWABLE_STATUSES },
              ...pendingMembershipFilter(ids),
            },
          }),
        )
      : Promise.resolve(0),
  ]);

  const pendingApprovalsCount =
    pendingLeaves +
    pendingRegs +
    pendingCompOff +
    pendingDocuments +
    pendingServiceRequests +
    pendingReimbursements;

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

  const canPeople = canUsers;
  const overviewVisibility = overviewPermissionVisibility(granted);
  const canLeaveToday = overviewVisibility.leave;
  const canOnboarding = overviewVisibility.onboarding;
  const localNow = now;
  const todayDate = toDate(todayInTimeZone(timeZone, localNow));
  const rosterWhere: Prisma.MembershipWhereInput = {
    ...employedWhere,
    employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
  };
  const openInviteWhere: Prisma.InviteWhereInput = {
    organizationId,
    kind: "EMPLOYEE",
    acceptedAt: null,
    expiresAt: { gt: localNow },
  };

  const [
    onLeaveRows,
    departmentGroups,
    departmentRows,
    joinerCount,
    joinerRows,
    onboardingMemberCount,
    onboardingMembers,
    onboardingInviteCount,
    onboardingInvites,
  ] = await Promise.all([
    canLeaveToday
      ? prisma.leaveRequest.findMany({
          where: {
            organizationId,
            status: "approved",
            startDate: { lte: todayDate },
            endDate: { gte: todayDate },
            ...(canUsers
              ? { membership: rosterWhere }
              : {
                  membership: {
                    employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
                  },
                  ...pendingMembershipFilter(leaveScopeIds),
                }),
          },
          distinct: ["membershipId"],
          select: { membershipId: true },
        })
      : Promise.resolve([] as Array<{ membershipId: string }>),
    canPeople
      ? prisma.membership.groupBy({
          by: ["departmentId", "employmentStatus"],
          where: employedWhere,
          _count: { _all: true },
        })
      : Promise.resolve(
          [] as Array<{
            departmentId: string | null;
            employmentStatus: string;
            _count: { _all: number };
          }>,
        ),
    canPeople
      ? prisma.department.findMany({
          where: { organizationId, status: "active" },
          select: { id: true, name: true },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([] as Array<{ id: string; name: string }>),
    canPeople
      ? prisma.membership.count({
          where: {
            ...rosterWhere,
            OR: [
              { joinedOn: { gte: toDate(monthStart.date) } },
              { joinedOn: null, createdAt: { gte: monthStart.instant } },
              { movesIn: { some: { effectiveOn: { gte: toDate(monthStart.date) } } } },
            ],
          },
        })
      : Promise.resolve(0),
    canPeople
      ? prisma.membership.findMany({
          where: {
            ...rosterWhere,
            OR: [
              { joinedOn: { gte: toDate(monthStart.date) } },
              { joinedOn: null, createdAt: { gte: monthStart.instant } },
              { movesIn: { some: { effectiveOn: { gte: toDate(monthStart.date) } } } },
            ],
          },
          orderBy: [{ joinedOn: "desc" }, { createdAt: "desc" }],
          select: {
            id: true,
            joinedOn: true,
            createdAt: true,
            movesIn: { select: { effectiveOn: true }, orderBy: { effectiveOn: "desc" }, take: 1 },
            roleSlug: true,
            user: { select: { id: true, firstName: true, lastName: true } },
            designation: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
    canOnboarding && canUsers
      ? prisma.membership.count({
          where: { ...rosterWhere, profileComplete: false },
        })
      : Promise.resolve(0),
    canOnboarding && canUsers
      ? prisma.membership.findMany({
          where: { ...rosterWhere, profileComplete: false },
          orderBy: { updatedAt: "desc" },
          take: 6,
          select: {
            id: true,
            joinedOn: true,
            createdAt: true,
            roleSlug: true,
            employeeNumber: true,
            departmentId: true,
            designationId: true,
            employmentType: true,
            user: { select: { id: true, firstName: true, lastName: true, phone: true } },
            department: { select: { name: true } },
            designation: { select: { name: true } },
            profile: { select: PROFILE_COMPLETION_SELECT },
            _count: { select: { documents: true } },
          },
        })
      : Promise.resolve([]),
    canOnboarding ? prisma.invite.count({ where: openInviteWhere }) : Promise.resolve(0),
    canOnboarding
      ? prisma.invite.findMany({
          where: openInviteWhere,
          orderBy: { createdAt: "desc" },
          take: 6,
          select: {
            id: true,
            email: true,
            roleSlug: true,
            createdAt: true,
            draft: true,
          },
        })
      : Promise.resolve([]),
  ]);

  const departmentCounts = new Map<string, number>();
  for (const row of departmentGroups) {
    const status = String(row.employmentStatus).toLowerCase();
    if (status !== "active" && status !== "on_leave") continue;
    const key = row.departmentId ?? "unassigned";
    departmentCounts.set(key, (departmentCounts.get(key) ?? 0) + row._count._all);
  }
  const departmentNameById = new Map(departmentRows.map((row) => [row.id, row.name]));
  const departmentItems = [...departmentCounts.entries()]
    .map(([id, count]) => ({
      id,
      name: id === "unassigned" ? "Unassigned" : (departmentNameById.get(id) ?? "Department"),
      count,
    }))
    .toSorted((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const inviteDrafts = onboardingInvites.map((invite) => ({
    invite,
    draft: parseDraft(invite.draft),
  }));
  const draftDepartmentIds = [
    ...new Set(
      inviteDrafts.map((row) => row.draft.departmentId).filter((id): id is string => Boolean(id)),
    ),
  ].filter((id) => !departmentNameById.has(id));
  const draftDesignationIds = [
    ...new Set(
      inviteDrafts.map((row) => row.draft.designationId).filter((id): id is string => Boolean(id)),
    ),
  ];
  const [extraDepartments, draftDesignations] = await Promise.all([
    draftDepartmentIds.length
      ? prisma.department.findMany({
          where: { organizationId, id: { in: draftDepartmentIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([] as Array<{ id: string; name: string }>),
    draftDesignationIds.length
      ? prisma.designation.findMany({
          where: { organizationId, id: { in: draftDesignationIds }, deletedAt: null },
          select: { id: true, name: true },
        })
      : Promise.resolve([] as Array<{ id: string; name: string }>),
  ]);
  for (const row of extraDepartments) departmentNameById.set(row.id, row.name);
  const designationNameById = new Map(draftDesignations.map((row) => [row.id, row.name]));

  const onboardingPendingRows = onboardingMembers.length
    ? await prisma.profileChangeRequest.findMany({
        where: {
          organizationId,
          membershipId: { in: onboardingMembers.map((member) => member.id) },
          status: "pending",
        },
        select: { membershipId: true, payload: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const onboardingPendingByMember = groupPendingChangesByMembership(onboardingPendingRows);

  const onboardingItems = [
    ...onboardingMembers.map((membership) => {
      const documentsCount = membership._count.documents;
      const pending = onboardingPendingByMember.get(membership.id) ?? [];
      const overlaid = applyPendingProfileOverlay(
        {
          user: membership.user,
          profile: (membership.profile as Record<string, unknown> | null) ?? null,
        },
        pending,
      );
      const progress = calculateProfileCompletionPercent({
        employeeNumber: membership.employeeNumber,
        departmentId: membership.departmentId,
        department: membership.department,
        designationId: membership.designationId,
        designation: membership.designation,
        roleName: membership.designation?.name || roleLabel(membership.roleSlug),
        employmentType: membership.employmentType,
        user: overlaid.user,
        profile: overlaid.profile,
        documentsCount,
      });
      const status = onboardingLabel({ kind: "member", documentsCount, progress });
      return {
        id: membership.id,
        name: personName(overlaid.user.firstName, overlaid.user.lastName),
        role: membership.designation?.name || roleLabel(membership.roleSlug),
        department: membership.department?.name ?? null,
        date: (membership.joinedOn ?? membership.createdAt).toISOString(),
        progress: status.progress,
        status: status.label,
        href: `/app/people/${membership.user.id}`,
        sortAt: (membership.joinedOn ?? membership.createdAt).getTime(),
      };
    }),
    ...inviteDrafts.map(({ invite, draft }) => {
      const departmentName =
        (draft.departmentId && departmentNameById.get(draft.departmentId)) || null;
      const designationName =
        (draft.designationId && designationNameById.get(draft.designationId)) || null;
      const progress = calculateProfileCompletionPercent({
        employeeNumber: draft.employeeNumber,
        departmentId: draft.departmentId,
        department: departmentName ? { name: departmentName } : null,
        designationId: draft.designationId,
        designation: designationName ? { name: designationName } : null,
        roleName: designationName || roleLabel(invite.roleSlug),
        employmentType: draft.employmentType,
        user: { phone: draft.phone },
        profile: draft.profile,
        documentsCount: 0,
      });
      const status = onboardingLabel({ kind: "invite", documentsCount: 0, progress });
      return {
        id: invite.id,
        name: personName(draft.firstName, draft.lastName, invite.email),
        role: designationName || roleLabel(invite.roleSlug),
        department: departmentName,
        date: invite.createdAt.toISOString(),
        progress: status.progress,
        status: status.label,
        href: `/app/people/invite/${invite.id}`,
        sortAt: invite.createdAt.getTime(),
      };
    }),
  ]
    .toSorted((a, b) => b.sortAt - a.sortAt)
    .slice(0, 6)
    .map(({ sortAt: _sortAt, ...item }) => item);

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
    const instanceGoogleConfigured = await googleSignInReady();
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
        onLeaveToday: canLeaveToday
          ? {
              available: true,
              count: onLeaveRows.length,
              href: "/app/leave",
            }
          : { available: false },
        onboarding: canOnboarding
          ? {
              available: true,
              count: onboardingMemberCount + onboardingInviteCount,
              href: "/app/people?roster=onboarding",
              items: onboardingItems,
            }
          : { available: false },
        departments: canPeople
          ? {
              available: true,
              total: departmentItems.reduce((sum, item) => sum + item.count, 0),
              items: departmentItems,
            }
          : { available: false },
        newJoiners: canPeople
          ? {
              available: true,
              count: joinerCount,
              href: "/app/people",
              items: joinerRows.map((membership) => ({
                id: membership.id,
                name: personName(membership.user.firstName, membership.user.lastName),
                title: membership.designation?.name || roleLabel(membership.roleSlug),
                joinedOn: (
                  membership.movesIn?.[0]?.effectiveOn ??
                  membership.joinedOn ??
                  membership.createdAt
                ).toISOString(),
                href: `/app/people/${membership.user.id}`,
              })),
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
