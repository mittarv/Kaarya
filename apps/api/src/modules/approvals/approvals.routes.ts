import { Router, type NextFunction, type Response } from "express";
import Busboy from "busboy";
import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { shouldExcludeOwnFromQueue } from "../../lib/approval-policy.js";
import {
  allowedDocumentMime,
  pendingVerificationWhere,
  serializePendingVerification,
} from "../../lib/employee-documents.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { prisma } from "../../lib/prisma.js";
import { REVIEWABLE_STATUSES } from "../payroll/reimbursement-policy.js";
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
  downloadServiceRequestAttachmentForReviewer,
  getServiceRequestDetailForApproval,
  listAllRequestTypes,
  listServiceRequestsForApproval,
  rejectServiceRequest,
  startReviewServiceRequest,
  updateRequestType,
  addReviewerServiceRequestComment,
} from "../employees/employee-requests.service.js";
import {
  loadServiceRequestReviewer,
  REQUEST_REVIEW_PERMISSIONS,
} from "../employees/request-review-access.js";

const router = Router();
router.use(
  requireAuth,
  requireOrgMember,
  requireAnyModuleEnabled("leave", "attendance", "employees", "reimbursements"),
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
  permission:
    "leave.approve" | "attendance.approve" | "documents.verify" | "reimbursement.claims.review",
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

const canRevealSensitiveFor = (req: AuthedRequest) =>
  (req.permissions || []).includes("people.reveal_sensitive") ||
  seesSensitiveValuesPlain({
    viewerUserId: req.user?.id,
    membershipRole: req.membershipRole,
    platformEntityAccess: req.platformEntityAccessActive,
  });

const ADDRESS_KEYS = [
  "addressLine1",
  "addressLine2",
  "city",
  "state",
  "postalCode",
  "country",
] as const;

const REVIEW_FIELD_LABELS: Record<string, string> = {
  identityDocumentType: "ID type",
  identityIssuingCountry: "Issuing country",
  identityExpiresOn: "Expires on",
  identityVerificationStatus: "ID verification",
  governmentId: "ID number",
  bankAccountHolderName: "Account holder",
  bankName: "Bank",
  bankCode: "Bank code",
  bankBranch: "Branch",
  bankAccountType: "Account type",
  bankVerificationStatus: "Bank verification",
  bankAccountNumber: "Account number",
  taxIdentifier: "Tax ID",
  uan: "UAN",
  pfNumber: "PF number",
  esicNumber: "ESIC number",
  addressLine1: "Address line 1",
  addressLine2: "Address line 2",
  city: "City",
  state: "State",
  postalCode: "Postal code",
  country: "Country",
};

const REVIEW_SECTION_BY_DOCUMENT: Record<string, string> = {
  id_proof: "identity",
  identity_document: "identity",
  bank_statutory: "bank",
  tax_form: "statutory",
  address_proof: "personal",
};

/**
 * Profile details a verifier compares against the uploaded document (e.g. the ID number
 * next to the ID card). Sensitive values stay masked unless the viewer may reveal them.
 */
export const documentReviewFields = (
  documentType: string,
  member: Parameters<typeof buildReviewSectionProfile>[0],
  canReveal: boolean,
) => {
  const section = REVIEW_SECTION_BY_DOCUMENT[documentType];
  if (!section) return [];
  const values = buildReviewSectionProfile(member, section, canReveal);
  const keys = section === "personal" ? ADDRESS_KEYS : Object.keys(values);
  return keys
    .filter((key) => REVIEW_FIELD_LABELS[key])
    .map((key) => ({
      key,
      label: REVIEW_FIELD_LABELS[key]!,
      value: values[key] === null || values[key] === undefined ? null : String(values[key]),
    }));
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
    "reimbursement.claims.review",
  ),
  runAsync(async (req, res) => {
    const granted = new Set(req.permissions ?? []);
    const [leaveOn, attendanceOn, employeesOn, reimbursementsOn] = await Promise.all([
      moduleEnabled(req.organizationId!, "leave"),
      moduleEnabled(req.organizationId!, "attendance"),
      moduleEnabled(req.organizationId!, "employees"),
      moduleEnabled(req.organizationId!, "reimbursements"),
    ]);

    const reimbursementCountPromise =
      reimbursementsOn && granted.has("reimbursement.claims.review")
        ? (async () => {
            const { membershipIds } = await membershipIdsForScope(
              req,
              "reimbursement.claims.review",
            );
            return prisma.reimbursementClaim.count({
              where: {
                entityId: req.organizationId!,
                status: { in: REVIEWABLE_STATUSES },
                ...(membershipIds === null ? {} : { membershipId: { in: membershipIds } }),
              },
            });
          })()
        : Promise.resolve(0);

    const canReviewRequests = REQUEST_REVIEW_PERMISSIONS.some((p) => granted.has(p));

    const excludeOwn = await shouldExcludeOwnFromQueue(prisma, req);
    const serviceRequestsPromise = canReviewRequests
      ? listServiceRequestsForApproval({
          organizationId: req.organizationId!,
          reviewer: await loadServiceRequestReviewer(req),
          status: "open",
          limit: 10,
          excludeMembershipId: excludeOwn && req.membershipId ? req.membershipId : undefined,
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
            const filtered =
              excludeOwn && req.membershipId
                ? rows.filter((row) => row.membershipId !== req.membershipId)
                : rows;
            return filtered.map(serializeLeaveRequest);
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
            const filtered =
              excludeOwn && req.membershipId
                ? rows.filter((row) => row.membershipId !== req.membershipId)
                : rows;
            return filtered.map(serializeRegularization);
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
            const filtered =
              excludeOwn && req.membershipId
                ? rows.filter((row) => row.membershipId !== req.membershipId)
                : rows;
            return filtered.map(serializeCompOffRequest);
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
                viewerUserId: excludeOwn ? req.user?.id : undefined,
              }),
              include: {
                uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
                membership: {
                  select: {
                    userId: true,
                    user: { select: { firstName: true, lastName: true, email: true, phone: true } },
                    profile: true,
                  },
                },
              },
              orderBy: { createdAt: "desc" },
            });
            const canReveal = canRevealSensitiveFor(req);
            return rows.map((row) => ({
              ...serializePendingVerification(row),
              relatedFields: documentReviewFields(
                row.documentType,
                {
                  user: row.membership.user,
                  profile: row.membership.profile as Record<string, unknown> | null,
                },
                canReveal,
              ),
            }));
          })()
        : Promise.resolve([]);

    const profileChangesPromise =
      employeesOn && granted.has("people.edit")
        ? (async () => {
            const rows = await prisma.profileChangeRequest.findMany({
              where: {
                organizationId: req.organizationId!,
                status: "pending",
                ...(excludeOwn && req.membershipId
                  ? { membershipId: { not: req.membershipId } }
                  : {}),
              },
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
            const canRevealSensitive = canRevealSensitiveFor(req);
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

    const [
      leave,
      regularizations,
      compOff,
      documents,
      profileChanges,
      serviceRequestsResult,
      reimbursementClaimsCount,
    ] = await Promise.all([
      leavePromise,
      regPromise,
      compOffPromise,
      documentsPromise,
      profileChangesPromise,
      serviceRequestsPromise,
      reimbursementCountPromise,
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
        reimbursementClaimsCount,
      },
    });
  }),
);

const reviewServiceRequests = requireAnyPermission(...REQUEST_REVIEW_PERMISSIONS);

/** GET /api/org/approvals/service-requests */
router.get(
  "/service-requests",
  requireAuth,
  reviewServiceRequests,
  runAsync(async (req, res) => {
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const assignedTo = typeof req.query.assignedTo === "string" ? req.query.assignedTo : undefined;
    const text = (key: string) =>
      typeof req.query[key] === "string" && req.query[key] ? String(req.query[key]) : undefined;
    const page = req.query.page ? Number.parseInt(String(req.query.page), 10) : 1;
    const limit = req.query.limit ? Number.parseInt(String(req.query.limit), 10) : 15;

    const excludeOwn = await shouldExcludeOwnFromQueue(prisma, req);
    const result = await listServiceRequestsForApproval({
      organizationId: req.organizationId!,
      reviewer: await loadServiceRequestReviewer(req),
      category,
      status,
      search,
      assignedTo,
      requestTypeId: text("requestTypeId"),
      departmentId: text("departmentId"),
      from: text("from"),
      to: text("to"),
      page,
      limit,
      excludeMembershipId: excludeOwn && req.membershipId ? req.membershipId : undefined,
    });

    res.json({ success: true, data: result });
  }),
);

/** GET /api/org/approvals/service-requests/:id */
router.get(
  "/service-requests/:id",
  requireAuth,
  reviewServiceRequests,
  runAsync(async (req, res) => {
    const detail = await getServiceRequestDetailForApproval(
      req.organizationId!,
      paramId(req.params.id),
      await loadServiceRequestReviewer(req),
    );
    res.json({ success: true, data: detail });
  }),
);

/** GET /api/org/approvals/service-requests/:id/attachments/:attachmentId/download */
router.get(
  "/service-requests/:id/attachments/:attachmentId/download",
  requireAuth,
  reviewServiceRequests,
  runAsync(async (req, res) => {
    const file = await downloadServiceRequestAttachmentForReviewer(
      req.organizationId!,
      paramId(req.params.id),
      paramId(req.params.attachmentId),
      await loadServiceRequestReviewer(req),
    );
    res.setHeader("Content-Type", file.mimeType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${encodeURIComponent(file.fileName)}"`,
    );
    res.setHeader("Content-Length", file.fileSize);
    res.send(file.buffer);
  }),
);

/** POST /api/org/approvals/service-requests/:id/start-review */
router.post(
  "/service-requests/:id/start-review",
  requireAuth,
  reviewServiceRequests,
  runAsync(async (req, res) => {
    await startReviewServiceRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewer: await loadServiceRequestReviewer(req),
    });
    res.json({ success: true, message: "Review started successfully." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/assign */
router.post(
  "/service-requests/:id/assign",
  requireAuth,
  reviewServiceRequests,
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
      reviewer: await loadServiceRequestReviewer(req),
    });
    res.json({ success: true, message: "Request reassigned successfully." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/approve */
router.post(
  "/service-requests/:id/approve",
  requireAuth,
  reviewServiceRequests,
  runAsync(async (req, res) => {
    const { fields, files } = await parseMultipart(req);
    const excludeOwn = await shouldExcludeOwnFromQueue(prisma, req);
    await approveServiceRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewer: await loadServiceRequestReviewer(req),
      comment: fields.comment,
      responseFile: files[0],
      allowSelfApproval: !excludeOwn,
    });
    res.json({ success: true, message: "Request approved successfully." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/reject */
router.post(
  "/service-requests/:id/reject",
  requireAuth,
  reviewServiceRequests,
  runAsync(async (req, res) => {
    const reason = (req.body as { reason?: string })?.reason || "";
    if (!reason || !reason.trim()) {
      res.status(400).json({ success: false, message: "Rejection reason is required." });
      return;
    }
    const excludeOwn = await shouldExcludeOwnFromQueue(prisma, req);
    await rejectServiceRequest({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewer: await loadServiceRequestReviewer(req),
      reason,
      allowSelfApproval: !excludeOwn,
    });
    res.json({ success: true, message: "Request rejected." });
  }),
);

/** POST /api/org/approvals/service-requests/:id/comments */
router.post(
  "/service-requests/:id/comments",
  requireAuth,
  reviewServiceRequests,
  runAsync(async (req, res) => {
    const { fields, files } = await parseMultipart(req);
    if (!fields.body || !fields.body.trim()) {
      res.status(400).json({ success: false, message: "Comment body is required." });
      return;
    }
    const comment = await addReviewerServiceRequestComment({
      organizationId: req.organizationId!,
      requestId: paramId(req.params.id),
      reviewer: await loadServiceRequestReviewer(req),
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
