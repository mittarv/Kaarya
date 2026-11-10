import { Router, type NextFunction, type Response } from "express";
import Busboy from "busboy";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import {
  allowedDocumentMime,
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
import {
  approveServiceRequest,
  assignServiceRequest,
  createRequestType,
  deleteRequestType,
  getServiceRequestDetailForApproval,
  listAllRequestTypes,
  listServiceRequestsForApproval,
  rejectServiceRequest,
  startReviewServiceRequest,
  updateRequestType,
  addReviewerServiceRequestComment,
} from "../employees/employee-requests.service.js";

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

const paramId = (value: string | string[] | undefined) => String(value ?? "");

type UploadedFile = {
  fileName: string;
  mimeType: string;
  buffer: Buffer;
};

const parseMultipart = (
  req: AuthedRequest,
): Promise<{ fields: Record<string, string>; files: UploadedFile[] }> =>
  new Promise((resolve, reject) => {
    const contentType = req.headers["content-type"] || "";
    if (!contentType.toLowerCase().includes("multipart/form-data")) {
      resolve({ fields: (req.body as Record<string, string>) || {}, files: [] });
      return;
    }

    const busboy = Busboy({
      headers: req.headers,
      limits: { files: 5, fileSize: 10 * 1024 * 1024 },
    });

    const fields: Record<string, string> = {};
    const files: UploadedFile[] = [];
    let tooLarge = false;
    let rejectedType = false;

    busboy.on("field", (name, value) => {
      fields[name] = value;
    });

    busboy.on("file", (_name, stream, info) => {
      const mime = info.mimeType.toLowerCase();
      if (!allowedDocumentMime(mime)) {
        rejectedType = true;
        stream.resume();
        return;
      }
      const chunks: Buffer[] = [];
      stream.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.on("limit", () => {
        tooLarge = true;
      });
      stream.on("end", () => {
        if (!stream.truncated && chunks.length) {
          files.push({
            fileName: info.filename || "attachment",
            mimeType: mime,
            buffer: Buffer.concat(chunks),
          });
        }
      });
    });

    busboy.on("error", (err) => reject(err));
    busboy.on("finish", () => {
      if (tooLarge) {
        const error = new Error("Each attachment must be 10 MB or smaller.");
        (error as unknown as { status: number }).status = 400;
        reject(error);
        return;
      }
      if (rejectedType) {
        const error = new Error("Attachments must be PDF, DOCX, JPG, or PNG files.");
        (error as unknown as { status: number }).status = 400;
        reject(error);
        return;
      }
      resolve({ fields, files });
    });

    req.pipe(busboy);
  });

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
  requireAnyPermission(
    "leave.approve",
    "attendance.approve",
    "documents.verify",
    "people.edit",
    "requests.hr.review",
    "requests.finance.review",
    "requests.types.manage",
  ),
  runAsync(async (req, res) => {
    const granted = new Set(req.permissions ?? []);
    const [leaveOn, attendanceOn, employeesOn] = await Promise.all([
      moduleEnabled(req.organizationId!, "leave"),
      moduleEnabled(req.organizationId!, "attendance"),
      moduleEnabled(req.organizationId!, "employees"),
    ]);

    const canReviewRequests =
      granted.has("requests.hr.review") ||
      granted.has("requests.finance.review") ||
      granted.has("people.edit") ||
      granted.has("documents.verify") ||
      granted.has("leave.approve") ||
      req.membershipRole === "org_admin";

    const serviceRequestsPromise = canReviewRequests
      ? listServiceRequestsForApproval({
          organizationId: req.organizationId!,
          viewerMembershipId: req.membershipId,
          viewerUserId: req.user?.id,
          permissions: req.permissions,
          isOrgAdmin: req.membershipRole === "org_admin",
          status: "open",
          limit: 10,
        })
      : Promise.resolve({
          items: [],
          counts: { all: 0, hr_admin: 0, finance: 0, forms: 0, other: 0 },
        });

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

    const [leave, regularizations, compOff, documents, profileChanges, serviceRequestsResult] =
      await Promise.all([
        leavePromise,
        regPromise,
        compOffPromise,
        documentsPromise,
        profileChangesPromise,
        serviceRequestsPromise,
      ]);
    res.json({
      success: true,
      data: {
        leave,
        regularizations,
        compOff,
        documents,
        profileChanges,
        serviceRequests: serviceRequestsResult.items,
        serviceRequestsCount: serviceRequestsResult.counts.all,
      },
    });
  }),
);

/** GET /api/org/approvals/service-requests */
router.get(
  "/service-requests",
  requireAuth,
  requireAnyPermission(
    "requests.hr.review",
    "requests.finance.review",
    "people.edit",
    "documents.verify",
    "leave.approve",
  ),
  runAsync(async (req, res) => {
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const assignedTo = typeof req.query.assignedTo === "string" ? req.query.assignedTo : undefined;
    const page = req.query.page ? Number.parseInt(String(req.query.page), 10) : 1;
    const limit = req.query.limit ? Number.parseInt(String(req.query.limit), 10) : 15;

    const result = await listServiceRequestsForApproval({
      organizationId: req.organizationId!,
      viewerMembershipId: req.membershipId,
      viewerUserId: req.user?.id,
      permissions: req.permissions,
      isOrgAdmin: req.membershipRole === "org_admin",
      category,
      status,
      search,
      assignedTo,
      page,
      limit,
    });

    res.json({ success: true, data: result });
  }),
);

/** GET /api/org/approvals/service-requests/:id */
router.get(
  "/service-requests/:id",
  requireAuth,
  requireAnyPermission(
    "requests.hr.review",
    "requests.finance.review",
    "people.edit",
    "documents.verify",
    "leave.approve",
  ),
  runAsync(async (req, res) => {
    const detail = await getServiceRequestDetailForApproval(
      req.organizationId!,
      paramId(req.params.id),
      req.membershipId,
    );
    res.json({ success: true, data: detail });
  }),
);

/** POST /api/org/approvals/service-requests/:id/start-review */
router.post(
  "/service-requests/:id/start-review",
  requireAuth,
  requireAnyPermission(
    "requests.hr.review",
    "requests.finance.review",
    "people.edit",
    "documents.verify",
    "leave.approve",
  ),
  runAsync(async (req, res) => {
    const reviewerName =
      `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
      req.user?.email ||
      "Reviewer";

    await startReviewServiceRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewerMembershipId: req.membershipId!,
      reviewerUserId: req.user!.id,
      reviewerName,
    });

    res.json({ success: true, message: "Review started successfully." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/assign */
router.post(
  "/service-requests/:id/assign",
  requireAuth,
  requireAnyPermission(
    "requests.hr.review",
    "requests.finance.review",
    "people.edit",
    "documents.verify",
    "leave.approve",
  ),
  runAsync(async (req, res) => {
    const { membershipId } = (req.body as { membershipId?: string }) || {};
    if (!membershipId) {
      res.status(400).json({ success: false, message: "Assignee membership ID is required." });
      return;
    }
    await assignServiceRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      assigneeMembershipId: membershipId,
      actorUserId: req.user!.id,
    });
    res.json({ success: true, message: "Request reassigned successfully." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/approve */
router.post(
  "/service-requests/:id/approve",
  requireAuth,
  requireAnyPermission(
    "requests.hr.review",
    "requests.finance.review",
    "people.edit",
    "documents.verify",
    "leave.approve",
  ),
  runAsync(async (req, res) => {
    const { fields, files } = await parseMultipart(req);
    const responseFile = files.length > 0 ? files[0] : undefined;
    const reviewerName =
      `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
      req.user?.email ||
      "Reviewer";

    await approveServiceRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewerMembershipId: req.membershipId!,
      reviewerUserId: req.user!.id,
      reviewerName,
      comment: fields.comment,
      responseFile,
    });

    res.json({ success: true, message: "Request approved successfully." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/reject */
router.post(
  "/service-requests/:id/reject",
  requireAuth,
  requireAnyPermission(
    "requests.hr.review",
    "requests.finance.review",
    "people.edit",
    "documents.verify",
    "leave.approve",
  ),
  runAsync(async (req, res) => {
    const reason = (req.body as { reason?: string })?.reason || "";
    if (!reason || !reason.trim()) {
      res.status(400).json({ success: false, message: "Rejection reason is required." });
      return;
    }
    const reviewerName =
      `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
      req.user?.email ||
      "Reviewer";

    await rejectServiceRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewerMembershipId: req.membershipId!,
      reviewerUserId: req.user!.id,
      reviewerName,
      reason,
    });

    res.json({ success: true, message: "Request rejected." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/comments */
router.post(
  "/service-requests/:id/comments",
  requireAuth,
  requireAnyPermission(
    "requests.hr.review",
    "requests.finance.review",
    "people.edit",
    "documents.verify",
    "leave.approve",
  ),
  runAsync(async (req, res) => {
    const { fields, files } = await parseMultipart(req);
    if (!fields.body || !fields.body.trim()) {
      res.status(400).json({ success: false, message: "Comment body is required." });
      return;
    }
    const reviewerName =
      `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() ||
      req.user?.email ||
      "Reviewer";

    const comment = await addReviewerServiceRequestComment({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewerUserId: req.user!.id,
      reviewerName,
      reviewerMembershipId: req.membershipId!,
      body: fields.body,
      attachments: files,
    });

    res.status(201).json({ success: true, data: comment });
  }),
);

/** GET /api/org/approvals/request-types */
router.get(
  "/request-types",
  requireAuth,
  requireAnyPermission("requests.types.manage", "people.edit", "structure.manage"),
  runAsync(async (req, res) => {
    const types = await listAllRequestTypes(req.organizationId!);
    res.json({ success: true, data: types });
  }),
);

/** POST /api/org/approvals/request-types */
router.post(
  "/request-types",
  requireAuth,
  requireAnyPermission("requests.types.manage", "people.edit", "structure.manage"),
  runAsync(async (req, res) => {
    const body = (req.body as Record<string, any>) || {};
    const created = await createRequestType({
      organizationId: req.organizationId!,
      name: body.name,
      category: body.category,
      description: body.description,
      reviewerPermission: body.reviewerPermission,
      attachmentRequired: body.attachmentRequired,
      needsAddressedTo: body.needsAddressedTo,
      needsRequiredBy: body.needsRequiredBy,
      needsFinancialYear: body.needsFinancialYear,
      responseDocumentRequired: body.responseDocumentRequired,
      allowMultipleOpen: body.allowMultipleOpen,
      status: body.status,
      actorUserId: req.user?.id,
    });
    res.status(201).json({ success: true, data: created, message: "Request type created." });
  }),
);

/** PUT /api/org/approvals/request-types/:id */
router.put(
  "/request-types/:id",
  requireAuth,
  requireAnyPermission("requests.types.manage", "people.edit", "structure.manage"),
  runAsync(async (req, res) => {
    const body = (req.body as Record<string, any>) || {};
    const updated = await updateRequestType({
      organizationId: req.organizationId!,
      id: paramId(req.params.id),
      name: body.name,
      category: body.category,
      description: body.description,
      reviewerPermission: body.reviewerPermission,
      attachmentRequired: body.attachmentRequired,
      needsAddressedTo: body.needsAddressedTo,
      needsRequiredBy: body.needsRequiredBy,
      needsFinancialYear: body.needsFinancialYear,
      responseDocumentRequired: body.responseDocumentRequired,
      allowMultipleOpen: body.allowMultipleOpen,
      status: body.status,
      actorUserId: req.user?.id,
    });
    res.json({ success: true, data: updated, message: "Request type updated." });
  }),
);

/** DELETE /api/org/approvals/request-types/:id */
router.delete(
  "/request-types/:id",
  requireAuth,
  requireAnyPermission("requests.types.manage", "people.edit", "structure.manage"),
  runAsync(async (req, res) => {
    const result = await deleteRequestType(
      req.organizationId!,
      paramId(req.params.id),
      req.user?.id,
    );
    res.json({
      success: true,
      message: result.deactivated
        ? "Request type has existing requests and was marked inactive."
        : "Request type deleted.",
      data: result,
    });
  }),
);

export default router;
