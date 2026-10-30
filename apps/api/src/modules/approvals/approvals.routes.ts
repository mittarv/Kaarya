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
  requireAnyPermission("leave.approve", "attendance.approve", "documents.verify"),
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

    const [leave, regularizations, compOff, documents] = await Promise.all([
      leavePromise,
      regPromise,
      compOffPromise,
      documentsPromise,
    ]);
    res.json({ success: true, data: { leave, regularizations, compOff, documents } });
  }),
);

export default router;
