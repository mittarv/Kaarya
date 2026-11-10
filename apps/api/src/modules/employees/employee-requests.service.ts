import { randomUUID } from "node:crypto";
import { writeAuditLog } from "../../lib/audit.js";
import { allowedDocumentMime, supersedeEmployeeDocument } from "../../lib/employee-documents.js";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { employeeRequestAttachmentObjectKey } from "../../lib/storage/document-keys.js";
import {
  notifyEmployeeRequestComment,
  notifyEmployeeRequestSubmitted,
  notifyEmployeeRequestWithdrawn,
  type EmployeeRequestNotice,
} from "../notifications/events/employee-requests.js";

export type ServiceRequestCategory = "hr_admin" | "finance" | "forms" | "other";

export type UnifiedRequestCategory =
  | ServiceRequestCategory
  | "document_review"
  | "leave"
  | "comp_off"
  | "regularization"
  | "reimbursement"
  | "profile_change"
  | "resignation";

export type CommonRequestStatus =
  "pending" | "under_review" | "approved" | "rejected" | "withdrawn";

export type UnifiedRequestItem = {
  id: string;
  sourceType:
    | "service_request"
    | "leave"
    | "comp_off"
    | "regularization"
    | "document"
    | "profile_change"
    | "reimbursement"
    | "resignation"
    | "form16";
  sourceId: string;
  reference: string;
  category: UnifiedRequestCategory;
  categoryLabel: string;
  requestTypeLabel: string;
  commonStatus: CommonRequestStatus;
  nativeStatus: string;
  displayStatus: string;
  submittedAt: string;
  updatedAt: string;
  assignedTo?: string | null;
  details?: string | null;
  decisionReason?: string | null;
  canWithdraw: boolean;
  canReupload?: boolean;
  hasResponseDocument: boolean;
  link?: string;
  attachmentsCount?: number;
  commentsCount?: number;
};

export const CATEGORY_LABELS: Record<UnifiedRequestCategory, string> = {
  hr_admin: "HR Administration",
  finance: "Finance",
  forms: "Forms",
  document_review: "Document Review",
  leave: "Leave",
  comp_off: "Comp Off",
  regularization: "Attendance Regularization",
  reimbursement: "Reimbursement",
  profile_change: "Profile Change",
  resignation: "Resignation",
  other: "Other",
};

export const DEFAULT_REQUEST_TYPES = [
  // HR Administration
  {
    name: "Employment verification letter",
    category: "hr_admin",
    description: "Request an official letter verifying your employment status and title.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: true,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "Salary certificate",
    category: "hr_admin",
    description: "Request an official certificate detailing your current compensation.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: true,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "Address proof letter",
    category: "hr_admin",
    description: "Request proof of current residential address as per company records.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: true,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "Experience letter",
    category: "hr_admin",
    description: "Request an experience or service duration certificate.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: false,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "NOC",
    category: "hr_admin",
    description: "Request a No Objection Certificate for travel, visa or educational purposes.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: true,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "Bonafide certificate",
    category: "hr_admin",
    description: "Request a bonafide employee certificate.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: true,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "ID card request",
    category: "hr_admin",
    description: "Request a replacement or updated company identification card.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: false,
    responseDocumentRequired: false,
    allowMultipleOpen: false,
  },
  // Finance
  {
    name: "Salary breakup letter",
    category: "finance",
    description: "Request a detailed salary breakup structure for banking or verification.",
    reviewerPermission: "finance",
    attachmentRequired: false,
    needsAddressedTo: true,
    needsRequiredBy: true,
    needsFinancialYear: false,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "Tax / investment query",
    category: "finance",
    description: "Inquire regarding tax deductions, TDS calculations, or investment declarations.",
    reviewerPermission: "finance",
    attachmentRequired: false,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: true,
    responseDocumentRequired: false,
    allowMultipleOpen: true,
  },
  {
    name: "Bank detail change confirmation",
    category: "finance",
    description: "Submit bank account change details with supporting proof.",
    reviewerPermission: "finance",
    attachmentRequired: true,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: false,
    responseDocumentRequired: false,
    allowMultipleOpen: false,
  },
  {
    name: "Finance document submission",
    category: "finance",
    description: "Submit declarations, investment proofs, or statutory finance forms.",
    reviewerPermission: "finance",
    attachmentRequired: true,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: true,
    responseDocumentRequired: false,
    allowMultipleOpen: true,
  },
  // Forms
  {
    name: "Form 16 request",
    category: "forms",
    description: "Request Form 16 certificate for a previous financial year.",
    reviewerPermission: "finance",
    attachmentRequired: false,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: true,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "Form 12BA",
    category: "forms",
    description: "Request statement of perquisites and other fringe benefits.",
    reviewerPermission: "finance",
    attachmentRequired: false,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: true,
    responseDocumentRequired: true,
    allowMultipleOpen: false,
  },
  {
    name: "PF / ESIC forms",
    category: "forms",
    description: "Request assistance or attestation for PF / ESIC transfer or withdrawal.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: false,
    responseDocumentRequired: false,
    allowMultipleOpen: true,
  },
  // Other
  {
    name: "General administrative request",
    category: "other",
    description: "Any other administrative or workplace inquiry.",
    reviewerPermission: "hr",
    attachmentRequired: false,
    needsAddressedTo: false,
    needsRequiredBy: false,
    needsFinancialYear: false,
    responseDocumentRequired: false,
    allowMultipleOpen: true,
  },
];

/**
 * Ensures default request types are seeded for the organization.
 */
export const seedDefaultRequestTypes = async (organizationId: string) => {
  const count = await prisma.employeeRequestType.count({ where: { organizationId } });
  if (count > 0) return;

  await prisma.employeeRequestType.createMany({
    data: DEFAULT_REQUEST_TYPES.map((t) => ({
      organizationId,
      name: t.name,
      category: t.category,
      description: t.description,
      reviewerPermission: t.reviewerPermission,
      attachmentRequired: t.attachmentRequired,
      needsAddressedTo: t.needsAddressedTo,
      needsRequiredBy: t.needsRequiredBy,
      needsFinancialYear: t.needsFinancialYear,
      responseDocumentRequired: t.responseDocumentRequired,
      allowMultipleOpen: t.allowMultipleOpen,
      status: "active",
    })),
  });
};

/**
 * Returns active request types for the organization.
 */
export const getActiveRequestTypes = async (organizationId: string) => {
  await seedDefaultRequestTypes(organizationId);
  return prisma.employeeRequestType.findMany({
    where: { organizationId, status: "active" },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });
};

/**
 * Generates the next sequential reference number REQ-YYYY-NNNNN.
 */
export const getNextReferenceNumber = async (organizationId: string): Promise<string> => {
  const year = new Date().getFullYear();
  const prefix = `REQ-${year}-`;

  const latest = await prisma.employeeRequest.findFirst({
    where: {
      organizationId,
      reference: { startsWith: prefix },
    },
    orderBy: { reference: "desc" },
    select: { reference: true },
  });

  let nextSequence = 1;
  if (latest?.reference) {
    const parts = latest.reference.split("-");
    const num = Number.parseInt(parts[2] || "0", 10);
    if (!Number.isNaN(num)) {
      nextSequence = num + 1;
    }
  }

  const padded = nextSequence.toString().padStart(5, "0");
  return `${prefix}${padded}`;
};

/**
 * Upserts a row into RequestIndex for unified lookups.
 */
export const syncRequestIndex = async (data: {
  organizationId: string;
  sourceType: string;
  sourceId: string;
  reference: string;
  membershipId: string;
  category: string;
  requestTypeLabel: string;
  commonStatus: string;
  nativeStatus: string;
  assignedToMembershipId?: string | null;
  submittedAt?: Date;
}) => {
  try {
    await prisma.requestIndex.upsert({
      where: {
        sourceType_sourceId: {
          sourceType: data.sourceType,
          sourceId: data.sourceId,
        },
      },
      create: {
        organizationId: data.organizationId,
        sourceType: data.sourceType,
        sourceId: data.sourceId,
        reference: data.reference,
        membershipId: data.membershipId,
        category: data.category,
        requestTypeLabel: data.requestTypeLabel,
        commonStatus: data.commonStatus,
        nativeStatus: data.nativeStatus,
        assignedToMembershipId: data.assignedToMembershipId,
        submittedAt: data.submittedAt || new Date(),
      },
      update: {
        reference: data.reference,
        category: data.category,
        requestTypeLabel: data.requestTypeLabel,
        commonStatus: data.commonStatus,
        nativeStatus: data.nativeStatus,
        assignedToMembershipId: data.assignedToMembershipId,
      },
    });
  } catch {
    // Non-blocking sync
  }
};

export type CreateServiceRequestInput = {
  organizationId: string;
  membershipId: string;
  userId: string;
  requestTypeId: string;
  details: string;
  addressedTo?: string | null;
  requiredBy?: string | null;
  financialYear?: string | null;
  attachments?: Array<{
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  }>;
};

/**
 * Creates a new service request with validation and attachment storage.
 */
export const createServiceRequest = async (input: CreateServiceRequestInput) => {
  const requestType = await prisma.employeeRequestType.findFirst({
    where: {
      id: input.requestTypeId,
      organizationId: input.organizationId,
      status: "active",
    },
  });

  if (!requestType) {
    const error = new Error("Invalid or inactive request type.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  const details = input.details?.trim();
  if (!details) {
    const error = new Error("Details / purpose is required.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }
  if (details.length > 2000) {
    const error = new Error("Details / purpose cannot exceed 2,000 characters.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  if (requestType.needsAddressedTo && !input.addressedTo?.trim()) {
    const error = new Error('"Addressed to" is required for this request type.');
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  let requiredByDate: Date | null = null;
  if (requestType.needsRequiredBy) {
    if (!input.requiredBy) {
      const error = new Error('"Required by" date is required for this request type.');
      (error as unknown as { status: number }).status = 400;
      throw error;
    }
    requiredByDate = new Date(`${input.requiredBy.slice(0, 10)}T00:00:00.000Z`);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    if (requiredByDate < today) {
      const error = new Error('"Required by" date cannot be in the past.');
      (error as unknown as { status: number }).status = 400;
      throw error;
    }
  }

  if (requestType.needsFinancialYear && !input.financialYear?.trim()) {
    const error = new Error("Financial year is required for this request type.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  const attachments = input.attachments || [];
  if (requestType.attachmentRequired && attachments.length === 0) {
    const error = new Error("At least one attachment is required for this request type.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  if (attachments.length > 5) {
    const error = new Error("You can upload a maximum of 5 attachments.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  // Duplicate open check
  if (!requestType.allowMultipleOpen) {
    const openRequest = await prisma.employeeRequest.findFirst({
      where: {
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        requestTypeId: requestType.id,
        status: { in: ["pending", "under_review"] },
      },
      select: { id: true, reference: true },
    });

    if (openRequest) {
      const error = new Error(
        `You already have an open request of this type (${openRequest.reference}).`,
      );
      (
        error as unknown as { status: number; existingId: string; existingReference: string }
      ).status = 409;
      (
        error as unknown as { status: number; existingId: string; existingReference: string }
      ).existingId = openRequest.id;
      (
        error as unknown as { status: number; existingId: string; existingReference: string }
      ).existingReference = openRequest.reference;
      throw error;
    }
  }

  // Form 16 published check
  if (requestType.name.toLowerCase().includes("form 16") && input.financialYear) {
    const publishedDoc = await prisma.taxDocument.findFirst({
      where: {
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        financialYear: input.financialYear.trim(),
        status: "published",
      },
    });

    if (publishedDoc) {
      const error = new Error(
        `Form 16 for FY ${input.financialYear} is already published and available for direct download.`,
      );
      (error as unknown as { status: number; documentId: string }).status = 409;
      (error as unknown as { status: number; documentId: string }).documentId = publishedDoc.id;
      throw error;
    }
  }

  const reference = await getNextReferenceNumber(input.organizationId);

  // Store attachments in blob storage
  const storage = getBlobStorage();
  const createdAttachments: Array<{
    fileName: string;
    mimeType: string;
    fileSize: number;
    storageKey: string;
    uploadedByUserId: string;
    kind: string;
  }> = [];

  const uploadedKeys: string[] = [];
  try {
    for (const file of attachments) {
      const mime = file.mimeType.toLowerCase();
      if (!allowedDocumentMime(mime)) {
        throw new Error("Attachments must be PDF, DOCX, JPG, or PNG files.");
      }
      if (file.buffer.length > 10 * 1024 * 1024) {
        throw new Error("Each attachment must be 10 MB or smaller.");
      }

      const ext = mime.includes("pdf")
        ? "pdf"
        : mime.includes("word")
          ? "docx"
          : mime.includes("png")
            ? "png"
            : "jpg";

      const storageKey = `${randomUUID()}.${ext}`;
      const objectKey = employeeRequestAttachmentObjectKey(
        input.organizationId,
        reference,
        storageKey,
      );

      await storage.putObject(objectKey, file.buffer, mime);
      uploadedKeys.push(objectKey);

      createdAttachments.push({
        fileName: file.fileName,
        mimeType: mime,
        fileSize: file.buffer.length,
        storageKey,
        uploadedByUserId: input.userId,
        kind: "submission",
      });
    }

    const created = await prisma.employeeRequest.create({
      data: {
        organizationId: input.organizationId,
        reference,
        membershipId: input.membershipId,
        requestTypeId: requestType.id,
        details,
        addressedTo: input.addressedTo?.trim() || null,
        requiredBy: requiredByDate,
        financialYear: input.financialYear?.trim() || null,
        status: "pending",
        attachments: {
          create: createdAttachments,
        },
        events: {
          create: {
            action: "submitted",
            actorUserId: input.userId,
            toStatus: "pending",
          },
        },
      },
      include: {
        requestType: true,
        attachments: true,
        events: true,
      },
    });

    await syncRequestIndex({
      organizationId: input.organizationId,
      sourceType: "service_request",
      sourceId: created.id,
      reference: created.reference,
      membershipId: input.membershipId,
      category: requestType.category,
      requestTypeLabel: requestType.name,
      commonStatus: "pending",
      nativeStatus: "pending",
      submittedAt: created.createdAt,
    });

    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { firstName: true, lastName: true },
    });
    const actorName = user ? `${user.firstName} ${user.lastName}`.trim() : "Employee";

    await writeAuditLog(prisma, {
      organizationId: input.organizationId,
      actorUserId: input.userId,
      actorName,
      action: "CREATE",
      entityType: "employee_request",
      entityId: created.id,
      feature: "employee_requests",
      description: `Submitted ${requestType.name} request (${created.reference}).`,
      metadata: {
        reference: created.reference,
        requestTypeId: requestType.id,
        category: requestType.category,
      },
    });

    const notice: EmployeeRequestNotice = {
      id: created.id,
      reference: created.reference,
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      requestTypeId: requestType.id,
      status: "pending",
      category: requestType.category,
      requestTypeName: requestType.name,
      createdAt: created.createdAt,
    };
    notifyEmployeeRequestSubmitted(notice, { membershipId: input.membershipId, name: actorName });

    return created;
  } catch (err) {
    for (const key of uploadedKeys) {
      try {
        await storage.deleteObject(key);
      } catch {
        // cleanup failure ignored
      }
    }
    throw err;
  }
};

/**
 * Fetches all requests across all modules for the employee and produces a unified list.
 */
export const getUnifiedMyRequests = async (params: {
  organizationId: string;
  membershipId: string;
  status?: string;
  category?: string;
  search?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}) => {
  const { organizationId, membershipId } = params;

  // 1. Service requests
  const serviceRequests = await prisma.employeeRequest.findMany({
    where: { organizationId, membershipId },
    include: {
      requestType: true,
      assignedTo: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true } },
        },
      },
      attachments: { select: { id: true, kind: true } },
      _count: { select: { comments: true, attachments: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  // 2. Leave requests
  const leaves = await prisma.leaveRequest.findMany({
    where: { organizationId, membershipId },
    include: {
      leaveType: { select: { name: true } },
      approvedBy: {
        select: {
          user: { select: { firstName: true, lastName: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  // 3. Comp-off requests
  const compOffs = await prisma.compOffRequest.findMany({
    where: { organizationId, membershipId },
    include: {
      reviewedBy: {
        select: {
          user: { select: { firstName: true, lastName: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  // 4. Regularization requests
  const regularizations = await prisma.attendanceRegularizationRequest.findMany({
    where: { organizationId, membershipId },
    include: {
      approvedBy: {
        select: {
          user: { select: { firstName: true, lastName: true } },
        },
      },
    },
    orderBy: { createdAt: "desc" },
  });

  // 5. Employee Documents
  const documents = await prisma.employeeDocument.findMany({
    where: { organizationId, membershipId },
    orderBy: { createdAt: "desc" },
  });

  // 6. Profile Change requests
  const profileChanges = await prisma.profileChangeRequest.findMany({
    where: { organizationId, membershipId },
    orderBy: { createdAt: "desc" },
  });

  // 7. Reimbursement claims
  const reimbursements = await prisma.reimbursementClaim.findMany({
    where: { entityId: organizationId, membershipId },
    orderBy: { createdAt: "desc" },
  });

  // 8. Resignation / Exit case
  const exitCases = await prisma.exitCase.findMany({
    where: { organizationId, membershipId },
    orderBy: { createdAt: "desc" },
  });

  // 9. Tax Document (Form 16) requests
  const taxDocRequests = await prisma.taxDocumentRequest.findMany({
    where: { organizationId, membershipId },
    orderBy: { createdAt: "desc" },
  });

  const allItems: UnifiedRequestItem[] = [];

  // Map service requests
  for (const sr of serviceRequests) {
    const hasResponse = sr.attachments.some((a) => a.kind === "response");
    allItems.push({
      id: sr.id,
      sourceType: "service_request",
      sourceId: sr.id,
      reference: sr.reference,
      category: sr.requestType.category as ServiceRequestCategory,
      categoryLabel: CATEGORY_LABELS[sr.requestType.category as UnifiedRequestCategory] || "Other",
      requestTypeLabel: sr.requestType.name,
      commonStatus: sr.status as CommonRequestStatus,
      nativeStatus: sr.status,
      displayStatus: sr.status.charAt(0).toUpperCase() + sr.status.slice(1).replace("_", " "),
      submittedAt: sr.createdAt.toISOString(),
      updatedAt: sr.updatedAt.toISOString(),
      assignedTo: sr.assignedTo
        ? `${sr.assignedTo.user.firstName} ${sr.assignedTo.user.lastName}`.trim()
        : null,
      details: sr.details,
      decisionReason: sr.decisionReason,
      canWithdraw: sr.status === "pending",
      hasResponseDocument: hasResponse,
      commentsCount: sr._count.comments,
      attachmentsCount: sr._count.attachments,
    });
  }

  // Map leaves
  for (const lv of leaves) {
    const commonStatus: CommonRequestStatus =
      lv.status === "approved"
        ? "approved"
        : lv.status === "rejected"
          ? "rejected"
          : lv.status === "cancelled"
            ? "withdrawn"
            : "pending";

    allItems.push({
      id: `leave_${lv.id}`,
      sourceType: "leave",
      sourceId: lv.id,
      reference: `LV-${lv.id.slice(0, 8).toUpperCase()}`,
      category: "leave",
      categoryLabel: CATEGORY_LABELS.leave,
      requestTypeLabel: lv.leaveType?.name ? `${lv.leaveType.name} Leave` : "Leave Request",
      commonStatus,
      nativeStatus: lv.status,
      displayStatus: lv.status.charAt(0).toUpperCase() + lv.status.slice(1),
      submittedAt: lv.createdAt.toISOString(),
      updatedAt: lv.updatedAt.toISOString(),
      assignedTo: lv.approvedBy
        ? `${lv.approvedBy.user.firstName} ${lv.approvedBy.user.lastName}`.trim()
        : null,
      details: lv.reason,
      decisionReason: lv.decisionNote,
      canWithdraw: lv.status === "pending",
      hasResponseDocument: false,
      link: "time-leave?pane=requests",
    });
  }

  // Map comp-offs
  for (const co of compOffs) {
    const commonStatus: CommonRequestStatus =
      co.status === "approved"
        ? "approved"
        : co.status === "rejected"
          ? "rejected"
          : co.status === "cancelled"
            ? "withdrawn"
            : "pending";

    allItems.push({
      id: `comp_off_${co.id}`,
      sourceType: "comp_off",
      sourceId: co.id,
      reference: `CO-${co.id.slice(0, 8).toUpperCase()}`,
      category: "comp_off",
      categoryLabel: CATEGORY_LABELS.comp_off,
      requestTypeLabel: `Comp Off (${co.dayPortion === "half" ? "Half day" : "Full day"})`,
      commonStatus,
      nativeStatus: co.status,
      displayStatus: co.status.charAt(0).toUpperCase() + co.status.slice(1),
      submittedAt: co.createdAt.toISOString(),
      updatedAt: co.updatedAt.toISOString(),
      assignedTo: co.reviewedBy
        ? `${co.reviewedBy.user.firstName} ${co.reviewedBy.user.lastName}`.trim()
        : null,
      details: co.reason,
      decisionReason: co.decisionNote,
      canWithdraw: co.status === "pending",
      hasResponseDocument: false,
      link: "time-leave?pane=comp-off",
    });
  }

  // Map regularizations
  for (const reg of regularizations) {
    const commonStatus: CommonRequestStatus =
      reg.status === "approved"
        ? "approved"
        : reg.status === "rejected"
          ? "rejected"
          : reg.status === "cancelled"
            ? "withdrawn"
            : "pending";

    allItems.push({
      id: `reg_${reg.id}`,
      sourceType: "regularization",
      sourceId: reg.id,
      reference: `REG-${reg.id.slice(0, 8).toUpperCase()}`,
      category: "regularization",
      categoryLabel: CATEGORY_LABELS.regularization,
      requestTypeLabel: "Attendance Regularization",
      commonStatus,
      nativeStatus: reg.status,
      displayStatus: reg.status.charAt(0).toUpperCase() + reg.status.slice(1),
      submittedAt: reg.createdAt.toISOString(),
      updatedAt: reg.updatedAt.toISOString(),
      assignedTo: reg.approvedBy
        ? `${reg.approvedBy.user.firstName} ${reg.approvedBy.user.lastName}`.trim()
        : null,
      details: reg.reason,
      decisionReason: reg.decisionNote,
      canWithdraw: reg.status === "pending",
      hasResponseDocument: false,
      link: "time-leave?pane=regularization",
    });
  }

  // Map documents
  for (const doc of documents) {
    const commonStatus: CommonRequestStatus =
      doc.verificationStatus === "verified"
        ? "approved"
        : doc.verificationStatus === "rejected"
          ? "rejected"
          : "pending";

    allItems.push({
      id: `doc_${doc.id}`,
      sourceType: "document",
      sourceId: doc.id,
      reference: `DOC-${doc.id.slice(0, 8).toUpperCase()}`,
      category: "document_review",
      categoryLabel: CATEGORY_LABELS.document_review,
      requestTypeLabel: doc.title || "Document Verification",
      commonStatus,
      nativeStatus: doc.verificationStatus,
      displayStatus:
        doc.verificationStatus === "verified"
          ? "Approved · Verified"
          : doc.verificationStatus === "rejected"
            ? "Rejected"
            : "Pending Verification",
      submittedAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
      details: `Uploaded document: ${doc.fileName}`,
      decisionReason: doc.rejectionReason,
      canWithdraw: false,
      canReupload: doc.verificationStatus === "rejected",
      hasResponseDocument: false,
      link: "profile?tab=documents",
    });
  }

  // Map profile changes
  for (const pc of profileChanges) {
    const commonStatus: CommonRequestStatus =
      pc.status === "approved"
        ? "approved"
        : pc.status === "rejected"
          ? "rejected"
          : pc.status === "cancelled"
            ? "withdrawn"
            : "pending";

    allItems.push({
      id: `prof_${pc.id}`,
      sourceType: "profile_change",
      sourceId: pc.id,
      reference: `PROF-${pc.id.slice(0, 8).toUpperCase()}`,
      category: "profile_change",
      categoryLabel: CATEGORY_LABELS.profile_change,
      requestTypeLabel: `Profile Change: ${pc.section.replace(/_/g, " ")}`,
      commonStatus,
      nativeStatus: pc.status,
      displayStatus: pc.status.charAt(0).toUpperCase() + pc.status.slice(1),
      submittedAt: pc.createdAt.toISOString(),
      updatedAt: (pc.decidedAt || pc.createdAt).toISOString(),
      decisionReason: pc.decisionReason,
      canWithdraw: pc.status === "pending",
      hasResponseDocument: false,
      link: "profile",
    });
  }

  // Map reimbursements
  for (const rmb of reimbursements) {
    let commonStatus: CommonRequestStatus = "pending";
    if (rmb.status === "under_review") {
      commonStatus = "under_review";
    } else if (
      [
        "approved",
        "partially_approved",
        "ready_for_payout",
        "queued",
        "paid",
        "payment_failed",
      ].includes(rmb.status)
    ) {
      commonStatus = "approved";
    } else if (rmb.status === "rejected") {
      commonStatus = "rejected";
    } else if (rmb.status === "withdrawn") {
      commonStatus = "withdrawn";
    }

    const nativeLabel = rmb.status.replace(/_/g, " ");
    const displayStatus =
      commonStatus === "approved" && rmb.status !== "approved"
        ? `Approved · ${nativeLabel.charAt(0).toUpperCase() + nativeLabel.slice(1)}`
        : nativeLabel.charAt(0).toUpperCase() + nativeLabel.slice(1);

    allItems.push({
      id: `rmb_${rmb.id}`,
      sourceType: "reimbursement",
      sourceId: rmb.id,
      reference: `CLM-${rmb.id.slice(0, 8).toUpperCase()}`,
      category: "reimbursement",
      categoryLabel: CATEGORY_LABELS.reimbursement,
      requestTypeLabel: rmb.title || "Reimbursement Claim",
      commonStatus,
      nativeStatus: rmb.status,
      displayStatus,
      submittedAt: (rmb.submittedAt || rmb.createdAt).toISOString(),
      updatedAt: rmb.updatedAt.toISOString(),
      details: rmb.description,
      decisionReason: rmb.reviewerComment,
      canWithdraw: ["submitted", "draft"].includes(rmb.status),
      hasResponseDocument: false,
      link: "my-reimbursement",
    });
  }

  // Map resignation / exit
  for (const ec of exitCases) {
    let commonStatus: CommonRequestStatus = "under_review";
    if (ec.status === "draft") {
      commonStatus = "pending";
    } else if (ec.status === "closed") {
      commonStatus = "approved";
    }

    allItems.push({
      id: `exit_${ec.id}`,
      sourceType: "resignation",
      sourceId: ec.id,
      reference: `EXT-${ec.id.slice(0, 8).toUpperCase()}`,
      category: "resignation",
      categoryLabel: CATEGORY_LABELS.resignation,
      requestTypeLabel: "Resignation / Exit",
      commonStatus,
      nativeStatus: ec.status,
      displayStatus: ec.status.charAt(0).toUpperCase() + ec.status.slice(1),
      submittedAt: ec.createdAt.toISOString(),
      updatedAt: ec.updatedAt.toISOString(),
      details: `Exit type: ${ec.exitType}`,
      canWithdraw: false,
      hasResponseDocument: false,
      link: "profile",
    });
  }

  // Map Tax document requests
  for (const tdr of taxDocRequests) {
    const commonStatus: CommonRequestStatus = tdr.status === "fulfilled" ? "approved" : "pending";
    allItems.push({
      id: `tax_${tdr.id}`,
      sourceType: "form16",
      sourceId: tdr.id,
      reference: `TAX-${tdr.id.slice(0, 8).toUpperCase()}`,
      category: "forms",
      categoryLabel: CATEGORY_LABELS.forms,
      requestTypeLabel: `Form 16 Request (FY ${tdr.financialYear})`,
      commonStatus,
      nativeStatus: tdr.status,
      displayStatus: tdr.status === "fulfilled" ? "Approved · Fulfilled" : "Pending",
      submittedAt: tdr.requestedAt.toISOString(),
      updatedAt: tdr.updatedAt.toISOString(),
      details: tdr.note,
      canWithdraw: tdr.status === "open",
      hasResponseDocument: tdr.status === "fulfilled",
      link: "payslips",
    });
  }

  // Counts across all requests
  const counts = {
    all: allItems.length,
    open: allItems.filter((i) => i.commonStatus === "pending" || i.commonStatus === "under_review")
      .length,
    approved: allItems.filter((i) => i.commonStatus === "approved").length,
    rejected: allItems.filter((i) => i.commonStatus === "rejected").length,
    withdrawn: allItems.filter((i) => i.commonStatus === "withdrawn").length,
  };

  // Filter
  let filtered = allItems;

  if (params.status && params.status !== "all") {
    if (params.status === "open") {
      filtered = filtered.filter(
        (i) => i.commonStatus === "pending" || i.commonStatus === "under_review",
      );
    } else {
      filtered = filtered.filter((i) => i.commonStatus === params.status);
    }
  }

  if (params.category && params.category !== "all") {
    filtered = filtered.filter((i) => i.category === params.category);
  }

  if (params.search?.trim()) {
    const query = params.search.trim().toLowerCase();
    filtered = filtered.filter(
      (i) =>
        i.reference.toLowerCase().includes(query) ||
        i.requestTypeLabel.toLowerCase().includes(query) ||
        (i.details && i.details.toLowerCase().includes(query)) ||
        i.categoryLabel.toLowerCase().includes(query),
    );
  }

  if (params.from) {
    const fromDate = new Date(`${params.from}T00:00:00.000Z`);
    filtered = filtered.filter((i) => new Date(i.submittedAt) >= fromDate);
  }

  if (params.to) {
    const toDate = new Date(`${params.to}T23:59:59.999Z`);
    filtered = filtered.filter((i) => new Date(i.submittedAt) <= toDate);
  }

  // Sort descending by submittedAt
  filtered.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

  // Pagination
  const page = Math.max(1, params.page || 1);
  const limit = Math.max(1, Math.min(100, params.limit || 15));
  const total = filtered.length;
  const totalPages = Math.ceil(total / limit) || 1;
  const items = filtered.slice((page - 1) * limit, page * limit);

  return {
    items,
    total,
    page,
    limit,
    totalPages,
    counts,
  };
};

/**
 * Returns complete detail for an EmployeeRequest.
 */
export const getEmployeeRequestDetail = async (
  organizationId: string,
  membershipId: string,
  requestId: string,
) => {
  const req = await prisma.employeeRequest.findFirst({
    where: {
      id: requestId,
      organizationId,
      membershipId,
    },
    include: {
      requestType: true,
      assignedTo: {
        select: {
          id: true,
          user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
        },
      },
      decidedBy: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
        },
      },
      attachments: {
        include: {
          uploadedBy: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
        orderBy: { createdAt: "asc" },
      },
      comments: {
        include: {
          author: {
            select: { id: true, firstName: true, lastName: true, avatarUrl: true },
          },
          attachments: true,
        },
        orderBy: { createdAt: "asc" },
      },
      events: {
        include: {
          actor: {
            select: { id: true, firstName: true, lastName: true },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!req) {
    const error = new Error("Request not found.");
    (error as unknown as { status: number }).status = 404;
    throw error;
  }

  return req;
};

/**
 * Withdraws a pending EmployeeRequest.
 */
export const withdrawServiceRequest = async (
  organizationId: string,
  membershipId: string,
  userId: string,
  requestId: string,
) => {
  const existing = await prisma.employeeRequest.findFirst({
    where: { id: requestId, organizationId, membershipId },
    include: { requestType: true },
  });

  if (!existing) {
    const error = new Error("Request not found.");
    (error as unknown as { status: number }).status = 404;
    throw error;
  }

  if (existing.status !== "pending") {
    const error = new Error("Requests can only be withdrawn while Pending.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  const updated = await prisma.employeeRequest.update({
    where: { id: requestId },
    data: {
      status: "withdrawn",
      events: {
        create: {
          action: "withdrawn",
          actorUserId: userId,
          fromStatus: "pending",
          toStatus: "withdrawn",
        },
      },
    },
  });

  await syncRequestIndex({
    organizationId,
    sourceType: "service_request",
    sourceId: requestId,
    reference: existing.reference,
    membershipId,
    category: existing.requestType.category,
    requestTypeLabel: existing.requestType.name,
    commonStatus: "withdrawn",
    nativeStatus: "withdrawn",
  });

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { firstName: true, lastName: true },
  });
  const actorName = user ? `${user.firstName} ${user.lastName}`.trim() : "Employee";

  await writeAuditLog(prisma, {
    organizationId,
    actorUserId: userId,
    actorName,
    action: "UPDATE",
    entityType: "employee_request",
    entityId: requestId,
    feature: "employee_requests",
    description: `Withdrew request ${existing.reference}.`,
    metadata: { reference: existing.reference },
  });

  const notice: EmployeeRequestNotice = {
    id: existing.id,
    reference: existing.reference,
    organizationId,
    membershipId,
    requestTypeId: existing.requestTypeId,
    status: "withdrawn",
    category: existing.requestType.category,
    requestTypeName: existing.requestType.name,
    assignedToMembershipId: existing.assignedToMembershipId,
    createdAt: existing.createdAt,
  };
  notifyEmployeeRequestWithdrawn(notice, { membershipId, name: actorName });

  return updated;
};

/**
 * Adds a comment and optional attachments to an open EmployeeRequest.
 */
export const addServiceRequestComment = async (input: {
  organizationId: string;
  membershipId: string;
  userId: string;
  requestId: string;
  body: string;
  attachments?: Array<{
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  }>;
}) => {
  const req = await prisma.employeeRequest.findFirst({
    where: { id: input.requestId, organizationId: input.organizationId },
    include: { requestType: true },
  });

  if (!req) {
    const error = new Error("Request not found.");
    (error as unknown as { status: number }).status = 404;
    throw error;
  }

  // Access check: must be owner or reviewer
  const isOwner = req.membershipId === input.membershipId;
  if (!isOwner) {
    const error = new Error("You do not have access to this request.");
    (error as unknown as { status: number }).status = 403;
    throw error;
  }

  if (req.status !== "pending" && req.status !== "under_review") {
    const error = new Error("Comments can only be added to open requests.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  const commentBody = input.body.trim();
  if (!commentBody) {
    const error = new Error("Comment text is required.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  const storage = getBlobStorage();
  const attachmentRecords: Array<{
    fileName: string;
    mimeType: string;
    fileSize: number;
    storageKey: string;
    uploadedByUserId: string;
    kind: string;
    requestId: string;
  }> = [];

  const uploadedKeys: string[] = [];
  try {
    for (const file of input.attachments || []) {
      const mime = file.mimeType.toLowerCase();
      if (!allowedDocumentMime(mime)) {
        throw new Error("Attachments must be PDF, DOCX, JPG, or PNG files.");
      }
      if (file.buffer.length > 10 * 1024 * 1024) {
        throw new Error("Each attachment must be 10 MB or smaller.");
      }
      const ext = mime.includes("pdf")
        ? "pdf"
        : mime.includes("word")
          ? "docx"
          : mime.includes("png")
            ? "png"
            : "jpg";

      const storageKey = `${randomUUID()}.${ext}`;
      const objectKey = employeeRequestAttachmentObjectKey(
        input.organizationId,
        req.reference,
        storageKey,
      );

      await storage.putObject(objectKey, file.buffer, mime);
      uploadedKeys.push(objectKey);

      attachmentRecords.push({
        requestId: req.id,
        fileName: file.fileName,
        mimeType: mime,
        fileSize: file.buffer.length,
        storageKey,
        uploadedByUserId: input.userId,
        kind: "comment",
      });
    }

    const comment = await prisma.employeeRequestComment.create({
      data: {
        requestId: req.id,
        authorUserId: input.userId,
        body: commentBody,
        attachments: {
          create: attachmentRecords.map((a) => ({
            requestId: req.id,
            fileName: a.fileName,
            mimeType: a.mimeType,
            fileSize: a.fileSize,
            storageKey: a.storageKey,
            uploadedByUserId: a.uploadedByUserId,
            kind: "comment",
          })),
        },
      },
      include: {
        author: { select: { id: true, firstName: true, lastName: true, avatarUrl: true } },
        attachments: true,
      },
    });

    await prisma.employeeRequestEvent.create({
      data: {
        requestId: req.id,
        action: "commented",
        actorUserId: input.userId,
      },
    });

    await prisma.employeeRequest.update({
      where: { id: req.id },
      data: { updatedAt: new Date() },
    });

    const user = await prisma.user.findUnique({
      where: { id: input.userId },
      select: { firstName: true, lastName: true },
    });
    const actorName = user ? `${user.firstName} ${user.lastName}`.trim() : "User";

    const notice: EmployeeRequestNotice = {
      id: req.id,
      reference: req.reference,
      organizationId: input.organizationId,
      membershipId: req.membershipId,
      requestTypeId: req.requestTypeId,
      status: req.status,
      category: req.requestType.category,
      requestTypeName: req.requestType.name,
      assignedToMembershipId: req.assignedToMembershipId,
      createdAt: req.createdAt,
    };
    notifyEmployeeRequestComment(
      notice,
      { membershipId: input.membershipId, name: actorName },
      commentBody,
      isOwner,
    );

    return comment;
  } catch (err) {
    for (const key of uploadedKeys) {
      try {
        await storage.deleteObject(key);
      } catch {
        // cleanup failure ignored
      }
    }
    throw err;
  }
};

/**
 * Downloads an attachment file from storage after access verification.
 */
export const downloadRequestAttachment = async (
  organizationId: string,
  membershipId: string,
  attachmentId: string,
) => {
  const attachment = await prisma.employeeRequestAttachment.findFirst({
    where: { id: attachmentId },
    include: {
      request: true,
    },
  });

  if (!attachment || attachment.request.organizationId !== organizationId) {
    const error = new Error("Attachment not found.");
    (error as unknown as { status: number }).status = 404;
    throw error;
  }

  // Employee must be owner
  if (attachment.request.membershipId !== membershipId) {
    const error = new Error("You do not have access to this attachment.");
    (error as unknown as { status: number }).status = 403;
    throw error;
  }

  const objectKey = employeeRequestAttachmentObjectKey(
    organizationId,
    attachment.request.reference,
    attachment.storageKey,
  );

  const storage = getBlobStorage();
  const fileBuffer = await storage.getObject(objectKey);

  return {
    buffer: fileBuffer,
    fileName: attachment.fileName,
    mimeType: attachment.mimeType,
    fileSize: attachment.fileSize,
  };
};

/**
 * Re-uploads a rejected employee document.
 */
export const reuploadRejectedDocument = async (input: {
  organizationId: string;
  membershipId: string;
  userId: string;
  documentId: string;
  fileName: string;
  mimeType: string;
  buffer: Buffer;
}) => {
  const existing = await prisma.employeeDocument.findFirst({
    where: {
      id: input.documentId,
      organizationId: input.organizationId,
      membershipId: input.membershipId,
    },
  });

  if (!existing) {
    const error = new Error("Document not found.");
    (error as unknown as { status: number }).status = 404;
    throw error;
  }

  if (existing.verificationStatus !== "rejected") {
    const error = new Error("Only rejected documents can be re-uploaded.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  const updated = await supersedeEmployeeDocument({
    existingDocumentId: existing.id,
    organizationId: input.organizationId,
    membershipId: input.membershipId,
    uploadedByUserId: input.userId,
    oldStorageKey: existing.storageKey,
    title: existing.title,
    fileName: input.fileName,
    mimeType: input.mimeType,
    buffer: input.buffer,
    expiresOn: existing.expiresOn,
  });

  await syncRequestIndex({
    organizationId: input.organizationId,
    sourceType: "document",
    sourceId: existing.id,
    reference: `DOC-${existing.id.slice(0, 8).toUpperCase()}`,
    membershipId: input.membershipId,
    category: "document_review",
    requestTypeLabel: existing.title,
    commonStatus: "pending",
    nativeStatus: "pending",
  });

  return updated;
};

/**
 * Returns dashboard widget data (open count + latest 3 open requests).
 */
export const getMyRequestsDashboardWidget = async (
  organizationId: string,
  membershipId: string,
) => {
  const result = await getUnifiedMyRequests({
    organizationId,
    membershipId,
    status: "open",
    page: 1,
    limit: 3,
  });

  return {
    openCount: result.counts.open,
    recentOpen: result.items,
  };
};
