import { Router, type Response } from "express";
import Busboy from "busboy";
import { allowedDocumentMime } from "../../lib/employee-documents.js";
import { prisma } from "../../lib/prisma.js";
import { actorDisplayName } from "../../lib/audit.js";
import { shouldAutoApproveSelfRequest } from "../../lib/approval-policy.js";
import * as leaveService from "../leave/leave.service.js";
import { requireAuth, requireOrgMember, type AuthedRequest } from "../../middleware/auth.js";
import {
  addServiceRequestComment,
  createServiceRequest,
  downloadRequestAttachment,
  getActiveRequestTypes,
  getMyRequestsDashboardWidget,
  getEmployeeRequestDetail,
  getUnifiedMyRequests,
  isUpdateSource,
  listMyRequestUpdates,
  markMyRequestSeen,
  normalizeLineBreaks,
  reuploadRejectedDocument,
  withdrawDocumentRequest,
  withdrawProfileChangeRequest,
  withdrawServiceRequest,
} from "./employee-requests.service.js";

const router = Router();
router.use(requireAuth, requireOrgMember);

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
      fields[name] = normalizeLineBreaks(value);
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

// GET /api/org/my-requests/catalog
router.get("/catalog", async (req: AuthedRequest, res: Response) => {
  try {
    const types = await getActiveRequestTypes(req.organizationId!);
    res.json({ success: true, data: types });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to load request types.";
    res.status(status).json({ success: false, message });
  }
});

// GET /api/org/my-requests/dashboard-widget
router.get("/dashboard-widget", async (req: AuthedRequest, res: Response) => {
  try {
    const data = await getMyRequestsDashboardWidget(req.organizationId!, req.membershipId!);
    res.json({ success: true, data });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to load dashboard widget.";
    res.status(status).json({ success: false, message });
  }
});

// GET /api/org/my-requests/updates — own requests with unread updates (sidebar badge)
router.get("/updates", async (req: AuthedRequest, res: Response) => {
  try {
    const data = await listMyRequestUpdates(req.organizationId!, req.membershipId!);
    res.json({ success: true, data });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to load request updates.";
    res.status(status).json({ success: false, message });
  }
});

// POST /api/org/my-requests/seen — marks updates on one of my requests as read
router.post("/seen", async (req: AuthedRequest, res: Response) => {
  const { sourceType, sourceId } = (req.body ?? {}) as { sourceType?: string; sourceId?: string };
  if (!sourceType || !isUpdateSource(sourceType) || !sourceId) {
    res.status(400).json({ success: false, message: "A request source and id are required." });
    return;
  }
  try {
    const data = await markMyRequestSeen(
      req.organizationId!,
      req.membershipId!,
      sourceType,
      sourceId,
    );
    res.json({ success: true, data });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to update request.";
    res.status(status).json({ success: false, message });
  }
});

// GET /api/org/my-requests
router.get("/", async (req: AuthedRequest, res: Response) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const category = typeof req.query.category === "string" ? req.query.category : undefined;
    const search = typeof req.query.search === "string" ? req.query.search : undefined;
    const from = typeof req.query.from === "string" ? req.query.from : undefined;
    const to = typeof req.query.to === "string" ? req.query.to : undefined;
    const page = req.query.page ? Number.parseInt(String(req.query.page), 10) : 1;
    const limit = req.query.limit ? Number.parseInt(String(req.query.limit), 10) : 15;

    const data = await getUnifiedMyRequests({
      organizationId: req.organizationId!,
      membershipId: req.membershipId!,
      status,
      category,
      search,
      from,
      to,
      page,
      limit,
    });

    res.json({ success: true, data });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to load requests.";
    res.status(status).json({ success: false, message });
  }
});

// POST /api/org/my-requests
router.post("/", async (req: AuthedRequest, res: Response) => {
  try {
    const { fields, files } = await parseMultipart(req);
    const created = await createServiceRequest({
      organizationId: req.organizationId!,
      membershipId: req.membershipId!,
      userId: req.user!.id,
      requestTypeId: fields.requestTypeId,
      details: fields.details,
      addressedTo: fields.addressedTo,
      requiredBy: fields.requiredBy,
      financialYear: fields.financialYear,
      attachments: files,
      autoApproveSelf: await shouldAutoApproveSelfRequest(prisma, req, req.membershipId),
    });

    res.status(201).json({
      success: true,
      message: `Request ${created.reference} submitted successfully.`,
      data: created,
    });
  } catch (err: unknown) {
    const errorObj = err as {
      status?: number;
      message?: string;
      existingId?: string;
      existingReference?: string;
      documentId?: string;
    };
    const status = errorObj.status || 500;
    const message = errorObj.message || "Failed to submit request.";
    res.status(status).json({
      success: false,
      message,
      existingId: errorObj.existingId,
      existingReference: errorObj.existingReference,
      documentId: errorObj.documentId,
    });
  }
});

// GET /api/org/my-requests/attachments/:id/download
router.get("/attachments/:id/download", async (req: AuthedRequest, res: Response) => {
  try {
    const file = await downloadRequestAttachment(
      req.organizationId!,
      req.membershipId!,
      paramId(req.params.id),
    );

    res.setHeader("Content-Type", file.mimeType);
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${encodeURIComponent(file.fileName)}"`,
    );
    res.setHeader("Content-Length", file.fileSize);
    res.send(file.buffer);
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to download attachment.";
    res.status(status).json({ success: false, message });
  }
});

// POST /api/org/my-requests/documents/:id/reupload
router.post("/documents/:id/reupload", async (req: AuthedRequest, res: Response) => {
  try {
    const { files } = await parseMultipart(req);
    if (!files.length) {
      res.status(400).json({ success: false, message: "Choose a replacement document file." });
      return;
    }
    const uploaded = files[0];
    const row = await reuploadRejectedDocument({
      organizationId: req.organizationId!,
      membershipId: req.membershipId!,
      userId: req.user!.id,
      documentId: paramId(req.params.id),
      fileName: uploaded.fileName,
      mimeType: uploaded.mimeType,
      buffer: uploaded.buffer,
    });

    res.json({
      success: true,
      message: "Document re-uploaded and submitted for review.",
      data: row,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to re-upload document.";
    res.status(status).json({ success: false, message });
  }
});

// GET /api/org/my-requests/:id
router.get("/:id", async (req: AuthedRequest, res: Response) => {
  try {
    const data = await getEmployeeRequestDetail(
      req.organizationId!,
      req.membershipId!,
      paramId(req.params.id),
    );
    res.json({ success: true, data });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to load request detail.";
    res.status(status).json({ success: false, message });
  }
});

// POST /api/org/my-requests/:id/withdraw
router.post("/:id/withdraw", async (req: AuthedRequest, res: Response) => {
  const rawId = paramId(req.params.id);
  const targetId = rawId.startsWith("leave_")
    ? rawId.slice(6)
    : rawId.startsWith("prof_")
      ? rawId.slice(5)
      : rawId.startsWith("doc_")
        ? rawId.slice(4)
        : rawId;
  try {
    const updated = await withdrawServiceRequest(
      req.organizationId!,
      req.membershipId!,
      req.user!.id,
      targetId,
    );
    res.json({
      success: true,
      message: `Request ${updated.reference} has been withdrawn.`,
      data: updated,
    });
  } catch (err: unknown) {
    if ((err as { status?: number })?.status === 404) {
      // If not found in employeeRequest, check if it's a pending leave request
      const leave = await prisma.leaveRequest.findFirst({
        where: {
          id: targetId,
          organizationId: req.organizationId!,
          membershipId: req.membershipId!,
        },
      });
      if (leave) {
        if (leave.status !== "pending") {
          res
            .status(400)
            .json({ success: false, message: "Only pending leave requests can be withdrawn." });
          return;
        }
        const updatedLeave = await leaveService.cancelRequest({
          organizationId: req.organizationId!,
          requestId: leave.id,
          actorMembershipId: req.membershipId!,
          actorUserId: req.user!.id,
          actorName: actorDisplayName(req.user),
          cancelReason: "Withdrawn by employee",
          allowCancelStarted: false,
        });
        res.json({
          success: true,
          message: "Leave request has been withdrawn.",
          data: { id: updatedLeave.id, status: "withdrawn" },
        });
        return;
      }

      // If not found in employeeRequest or leaveRequest, check if it's a profile change request
      try {
        const updatedProfileChange = await withdrawProfileChangeRequest(
          req.organizationId!,
          req.membershipId!,
          req.user!.id,
          targetId,
        );
        res.json({
          success: true,
          message: "Profile change request has been withdrawn.",
          data: updatedProfileChange,
        });
        return;
      } catch (profileErr: unknown) {
        if ((profileErr as { status?: number })?.status === 404) {
          try {
            const updatedDocument = await withdrawDocumentRequest(
              req.organizationId!,
              req.membershipId!,
              req.user!.id,
              targetId,
            );
            res.json({
              success: true,
              message: "Document verification request has been withdrawn.",
              data: updatedDocument,
            });
            return;
          } catch (docErr: unknown) {
            const status = (docErr as { status?: number })?.status || 500;
            const message = (docErr as Error)?.message || "Failed to withdraw request.";
            res.status(status).json({ success: false, message });
            return;
          }
        }
        const status = (profileErr as { status?: number })?.status || 500;
        const message = (profileErr as Error)?.message || "Failed to withdraw request.";
        res.status(status).json({ success: false, message });
        return;
      }
    }

    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to withdraw request.";
    res.status(status).json({ success: false, message });
  }
});

// POST /api/org/my-requests/:id/comments
router.post("/:id/comments", async (req: AuthedRequest, res: Response) => {
  try {
    const { fields, files } = await parseMultipart(req);
    const comment = await addServiceRequestComment({
      organizationId: req.organizationId!,
      membershipId: req.membershipId!,
      userId: req.user!.id,
      requestId: paramId(req.params.id),
      body: fields.body || "",
      attachments: files,
    });

    res.status(201).json({
      success: true,
      message: "Comment added.",
      data: comment,
    });
  } catch (err: unknown) {
    const status = (err as { status?: number })?.status || 500;
    const message = (err as Error)?.message || "Failed to add comment.";
    res.status(status).json({ success: false, message });
  }
});

export const employeeRequestsRouter = router;
