import { Router, type NextFunction, type Response } from "express";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import {
  pendingVerificationWhere,
  serializePendingVerification,
} from "../../lib/employee-documents.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requireOrgMember,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { moduleEnabled, requireAnyModuleEnabled } from "../../middleware/module-enabled.js";
import * as attendanceService from "../attendance/attendance.service.js";
import { serializeRegularization } from "../attendance/serialize-attendance.js";
import * as compOffService from "../leave/comp-off.service.js";
import * as leaveService from "../leave/leave.service.js";
import { serializeCompOffRequest } from "../leave/serialize-comp-off.js";
import { serializeLeaveRequest } from "../leave/serialize-leave.js";
import { buildReviewSectionProfile, sanitizeReviewPayload } from "../employees/serialize-member.js";
import { seesSensitiveValuesPlain } from "../../lib/field-sensitivity.js";

const router = Router();
router.use(
  requireAuth,
  requireOrgMember,
  requireAnyModuleEnabled("leave", "attendance", "employees"),
);

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;

const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const viewerFromReq = (req: AuthedRequest) => loadDirectoryViewer(req);

const membershipIdsForScope = async (
  req: AuthedRequest,
  permission: "leave.approve" | "attendance.approve" | "documents.verify",
) => {
  const viewer = await viewerFromReq(req);
  if (!viewer) return { membershipIds: [] as string[] };

  const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
  const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
  if (!filter) {
    return { membershipIds: null as string[] | null };
  }
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, ...filter },
    select: { id: true },
  });
  return { membershipIds: rows.map((row) => row.id) };
};

/** GET /api/org/approvals/pending */
router.get(
  "/pending",
  requireAuth,
  requireAnyPermission("leave.approve", "attendance.approve", "documents.verify", "people.edit"),
  runAsync(async (req, res) => {
    const granted = new Set(req.permissions ?? []);
    const [leaveOn, attendanceOn, employeesOn] = await Promise.all([
      moduleEnabled(req.organizationId!, "leave"),
      moduleEnabled(req.organizationId!, "attendance"),
      moduleEnabled(req.organizationId!, "employees"),
    ]);

    const leavePromise =
      leaveOn && granted.has("leave.approve")
        ? (async () => {
            const { membershipIds } = await membershipIdsForScope(req, "leave.approve");
            const rows = await leaveService.listPendingApprovals({
              organizationId: req.organizationId!,
              membershipIds,
            });
            return rows.map(serializeLeaveRequest);
          })()
        : Promise.resolve([]);

    const regPromise =
      attendanceOn && granted.has("attendance.approve")
        ? (async () => {
            const { membershipIds } = await membershipIdsForScope(req, "attendance.approve");
            const rows = await attendanceService.listPendingRegularizations({
              organizationId: req.organizationId!,
              membershipIds,
            });
            return rows.map(serializeRegularization);
          })()
        : Promise.resolve([]);

    const compOffPromise =
      leaveOn && granted.has("leave.approve")
        ? (async () => {
            const { membershipIds } = await membershipIdsForScope(req, "leave.approve");
            const rows = await compOffService.listCompOffRequests({
              organizationId: req.organizationId!,
              membershipIds: membershipIds ?? undefined,
              status: "pending",
            });
            return rows.map(serializeCompOffRequest);
          })()
        : Promise.resolve([]);

    const documentsPromise =
      employeesOn && granted.has("documents.verify")
        ? (async () => {
            const { membershipIds } = await membershipIdsForScope(req, "documents.verify");
            const rows = await prisma.employeeDocument.findMany({
              where: pendingVerificationWhere({
                organizationId: req.organizationId!,
                membershipIds,
                viewerUserId: req.user?.id,
              }),
              include: {
                uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
                membership: {
                  select: {
                    userId: true,
                    user: { select: { firstName: true, lastName: true, email: true } },
                  },
                },
              },
              orderBy: { createdAt: "desc" },
            });
            return rows.map(serializePendingVerification);
          })()
        : Promise.resolve([]);

    const profileChangesPromise =
      employeesOn && granted.has("people.edit")
        ? (async () => {
            const rows = await prisma.profileChangeRequest.findMany({
              where: { organizationId: req.organizationId!, status: "pending" },
              orderBy: { createdAt: "desc" },
              take: 100,
            });
            const memberships = await prisma.membership.findMany({
              where: {
                id: { in: rows.map((row) => row.membershipId) },
                organizationId: req.organizationId!,
              },
              select: {
                id: true,
                employeeNumber: true,
                department: { select: { name: true } },
                designation: { select: { name: true } },
                user: {
                  select: { id: true, firstName: true, lastName: true, email: true, phone: true },
                },
                profile: true,
              },
            });
            const canRevealSensitive =
              (req.permissions || []).includes("people.reveal_sensitive") ||
              seesSensitiveValuesPlain({
                viewerUserId: req.user?.id,
                membershipRole: req.membershipRole,
                platformEntityAccess: req.platformEntityAccessActive,
              });
            const byId = new Map(memberships.map((row) => [row.id, row]));
            return rows.map((row) => {
              const member = byId.get(row.membershipId);
              const name = member
                ? `${member.user.firstName} ${member.user.lastName}`.trim() || member.user.email
                : "Employee";
              const currentProfile = member
                ? buildReviewSectionProfile(
                    {
                      user: member.user,
                      profile: member.profile as Record<string, unknown> | null,
                    },
                    row.section,
                    canRevealSensitive,
                  )
                : null;
              const payload = sanitizeReviewPayload(
                row.payload as Record<string, unknown>,
                canRevealSensitive,
              );
              return {
                id: row.id,
                membershipId: row.membershipId,
                userId: member?.user.id ?? null,
                employeeNumber: member?.employeeNumber ?? null,
                departmentName: member?.department?.name ?? null,
                designationName: member?.designation?.name ?? null,
                section: row.section,
                payload,
                currentProfile,
                status: row.status,
                name,
                email: member?.user.email ?? null,
                createdAt: row.createdAt.toISOString(),
              };
            });
          })()
        : Promise.resolve([]);

    const [leave, regularizations, compOff, documents, profileChanges] = await Promise.all([
      leavePromise,
      regPromise,
      compOffPromise,
      documentsPromise,
      profileChangesPromise,
    ]);
    res.json({
      success: true,
      data: { leave, regularizations, compOff, documents, profileChanges },
    });
  }),
);

export default router;
