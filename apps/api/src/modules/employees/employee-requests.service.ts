import { randomUUID } from "node:crypto";
import { writeAuditLog } from "../../lib/audit.js";
import {
  allowedDocumentMime,
  IDENTITY_FILE_TYPE,
  PROFILE_DOC_DECISION_RESOURCE_TYPE,
  supersedeEmployeeDocument,
} from "../../lib/employee-documents.js";
import type { Prisma } from "../../lib/prisma.js";
import { prisma } from "../../lib/prisma.js";
import { todayInTimeZone } from "../../lib/date-only.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { employeeRequestAttachmentObjectKey } from "../../lib/storage/document-keys.js";
import { permissionsForMember } from "../../lib/job-role-access.js";
import {
  canReviewServiceRequest,
  hasDesignatedReviewer,
  memberCanReviewServiceRequest,
  reviewableRequestsWhere,
  reviewPermissionFor,
  type ServiceRequestReviewer,
} from "./request-review-access.js";
import { reindexRequestSources } from "./request-index.js";
import {
  notifyEmployeeRequestAssigned,
  notifyEmployeeRequestComment,
  notifyEmployeeRequestSubmitted,
  notifyEmployeeRequestUnderReview,
  notifyEmployeeRequestApproved,
  notifyEmployeeRequestRejected,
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
  membershipId: string;
  /** Service requests only. */
  assignedToMembershipId?: string | null;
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
  leaveDetails?: {
    typeName: string | null;
    startDate: string;
    endDate: string;
  };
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
  resignation: "Exit",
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
  const existing = await prisma.employeeRequestType.findMany({
    where: { organizationId },
    select: { id: true, name: true, _count: { select: { requests: true } } },
    orderBy: { createdAt: "asc" },
  });

  // Prune any duplicate request types by name, keeping the one with requests or created first
  const seenNames = new Map<string, string>();
  const duplicateIdsToDelete: string[] = [];
  for (const row of existing) {
    const key = row.name.toLowerCase().trim();
    if (seenNames.has(key)) {
      if (row._count.requests === 0) {
        duplicateIdsToDelete.push(row.id);
      }
    } else {
      seenNames.set(key, row.id);
    }
  }

  if (duplicateIdsToDelete.length > 0) {
    await prisma.employeeRequestType.deleteMany({
      where: { id: { in: duplicateIdsToDelete } },
    });
  }

  const toCreate = DEFAULT_REQUEST_TYPES.filter((t) => !seenNames.has(t.name.toLowerCase().trim()));
  if (toCreate.length === 0) return;

  await prisma.employeeRequestType.createMany({
    data: toCreate.map((t) => ({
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
export const syncRequestIndex = async (
  data: {
    organizationId: string;
    sourceType: string;
    sourceId: string;
    reference?: string;
    membershipId?: string;
    category?: string;
    requestTypeLabel?: string;
    commonStatus?: string;
    nativeStatus?: string;
    assignedToMembershipId?: string | null;
    submittedAt?: Date;
  },
  db?: Prisma.TransactionClient,
) => {
  await reindexRequestSources(
    data.organizationId,
    data.sourceType as UnifiedSourceType,
    [data.sourceId],
    db,
  );
};

/** Normalizes CRLF/CR line breaks (e.g. from browser FormData serialization) to LF. */
export const normalizeLineBreaks = (value: string | null | undefined) =>
  typeof value === "string" ? value.replace(/\r\n?/g, "\n") : "";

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
  autoApproveSelf?: boolean;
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

  // Browser FormData serializes newlines as CRLF (\r\n), which would otherwise double-count line breaks against the 2,000-char textarea limit.
  const details = normalizeLineBreaks(input.details).trim();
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

    await reindexRequestSources(input.organizationId, "service_request", [created.id]);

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

    if (input.autoApproveSelf && !requestType.responseDocumentRequired) {
      await approveServiceRequest({
        organizationId: input.organizationId,
        requestId: created.id,
        reviewer: {
          membershipId: input.membershipId,
          userId: input.userId,
          name: actorName,
          scopes: {
            "requests.hr.review": null,
            "requests.finance.review": null,
          },
        },
        comment: "Auto-approved",
        allowSelfApproval: true,
      });
      return { ...created, status: "approved" as const };
    }

    const detailsObj =
      created.details && typeof created.details === "object" && !Array.isArray(created.details)
        ? (created.details as Record<string, unknown>)
        : null;
    const detailText = (keys: string[]) => {
      for (const k of keys) {
        const v = detailsObj?.[k];
        if (typeof v === "string" && v.trim()) return v.trim();
      }
      return null;
    };

    const notice: EmployeeRequestNotice = {
      id: created.id,
      reference: created.reference,
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      requestTypeId: requestType.id,
      status: "pending",
      category: requestType.category,
      reviewerPermission: requestType.reviewerPermission,
      requestTypeName: requestType.name,
      subject: detailText(["subject", "title"]) ?? created.reference,
      description: detailText(["description", "reason", "notes", "summary"]),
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
/** My Requests sources whose notifications count as "new updates" for the employee. */
const UPDATE_ENTITY_TYPES = {
  service_request: "employee_request",
  profile_change: "profile_change_request",
  document: "employee_document",
} as const;

type UpdateSource = keyof typeof UPDATE_ENTITY_TYPES;

export const isUpdateSource = (value: string): value is UpdateSource =>
  Object.prototype.hasOwnProperty.call(UPDATE_ENTITY_TYPES, value);

/**
 * The employee's own requests with unread notifications. Reviewers also receive request
 * notifications about other people, so each entity is checked against its owner.
 */
export const listMyRequestUpdates = async (organizationId: string, membershipId: string) => {
  const unread = await prisma.notification.findMany({
    where: {
      organizationId,
      recipientMembershipId: membershipId,
      readAt: null,
      entityType: { in: Object.values(UPDATE_ENTITY_TYPES) },
      entityId: { not: null },
    },
    select: { entityType: true, entityId: true },
    distinct: ["entityType", "entityId"],
  });
  const idsFor = (entityType: string) =>
    unread.filter((row) => row.entityType === entityType).map((row) => row.entityId!);

  const [requests, profileChanges, documents] = await Promise.all([
    prisma.employeeRequest.findMany({
      where: {
        organizationId,
        membershipId,
        id: { in: idsFor(UPDATE_ENTITY_TYPES.service_request) },
      },
      select: { id: true },
    }),
    prisma.profileChangeRequest.findMany({
      where: {
        organizationId,
        membershipId,
        id: { in: idsFor(UPDATE_ENTITY_TYPES.profile_change) },
      },
      select: { id: true },
    }),
    prisma.employeeDocument.findMany({
      where: { organizationId, membershipId, id: { in: idsFor(UPDATE_ENTITY_TYPES.document) } },
      select: { id: true },
    }),
  ]);

  const items = [
    ...requests.map((row) => ({ sourceType: "service_request" as const, sourceId: row.id })),
    ...profileChanges.map((row) => ({ sourceType: "profile_change" as const, sourceId: row.id })),
    ...documents.map((row) => ({ sourceType: "document" as const, sourceId: row.id })),
  ];
  return { count: items.length, items };
};

/** Marks the employee's notifications about one of their requests as read. */
export const markMyRequestSeen = async (
  organizationId: string,
  membershipId: string,
  sourceType: UpdateSource,
  sourceId: string,
) => {
  const result = await prisma.notification.updateMany({
    where: {
      organizationId,
      recipientMembershipId: membershipId,
      entityType: UPDATE_ENTITY_TYPES[sourceType],
      entityId: sourceId,
      readAt: null,
    },
    data: { readAt: new Date() },
  });
  return { marked: result.count };
};

const COMMON_STATUS_LABEL: Record<CommonRequestStatus, string> = {
  pending: "Pending",
  under_review: "Under review",
  approved: "Approved",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/** "Approved · Paid": the common status, followed by the feature's own status when it adds detail. */
export const withCommonStatus = (common: CommonRequestStatus, display: string) => {
  const label = COMMON_STATUS_LABEL[common];
  if (display.includes("·") || display.replace("_", " ").toLowerCase() === label.toLowerCase()) {
    return display;
  }
  return `${label} · ${display}`;
};

const isoDay = (value: Date) => value.toISOString().slice(0, 10);
const DEFAULT_LEAVE_TIMEZONE = "Asia/Kolkata";

/** Employees can withdraw pending or approved leave only before its start date, and only when auto-approval is off. */
export const leaveRequestCanWithdraw = (
  leave: { status: string; startDate: Date },
  autoApproval: boolean,
  today: string = todayInTimeZone(DEFAULT_LEAVE_TIMEZONE),
) =>
  !autoApproval &&
  (leave.status === "pending" || leave.status === "approved") &&
  isoDay(leave.startDate) > today;

/** Employees can withdraw submitted or under-review reimbursement claims unless external reimbursement mode is enabled. */
export const reimbursementClaimCanWithdraw = (claim: { status: string }, externalSource: boolean) =>
  !externalSource && ["submitted", "under_review"].includes(claim.status);

type UnifiedSourceType = UnifiedRequestItem["sourceType"];

export type CollectRequestsFilter = {
  organizationId: string;
  /** One employee's requests (My Requests); omit for organization-wide reads. */
  membershipId?: string;
  /** Only these records, per source; sources not listed are skipped. */
  sourceIds?: Partial<Record<UnifiedSourceType, string[]>>;
  /** Only records created on or after this date. */
  since?: Date;
  /** Read inside an open transaction so uncommitted changes are seen. */
  db?: Prisma.TransactionClient;
};

/**
 * Every request an employee can see in My Requests, mapped to the common shape. Also the
 * single source of truth for the request index, so both always agree on statuses.
 */
export const collectUnifiedRequests = async (
  filter: CollectRequestsFilter,
): Promise<UnifiedRequestItem[]> => {
  const { organizationId } = filter;
  const db = filter.db ?? prisma;
  const skip = (type: UnifiedSourceType) =>
    filter.sourceIds !== undefined && !filter.sourceIds[type]?.length;
  const scoped = (type: UnifiedSourceType) => ({
    ...(filter.membershipId ? { membershipId: filter.membershipId } : {}),
    ...(filter.sourceIds ? { id: { in: filter.sourceIds[type] ?? [] } } : {}),
    ...(filter.since ? { createdAt: { gte: filter.since } } : {}),
  });

  // 1. Service requests
  const serviceRequests = skip("service_request")
    ? []
    : await db.employeeRequest.findMany({
        where: { organizationId, ...scoped("service_request") },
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
  const leaves = skip("leave")
    ? []
    : await db.leaveRequest.findMany({
        where: { organizationId, ...scoped("leave") },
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

  let leaveAutoApproval = true;
  let leaveToday = todayInTimeZone(DEFAULT_LEAVE_TIMEZONE);
  if (leaves.length > 0) {
    try {
      const [settings, organization] = await Promise.all([
        db.leaveSettings.findUnique({
          where: { entityId: organizationId },
          select: { autoApproval: true },
        }),
        db.organization.findUnique({
          where: { id: organizationId },
          select: { timezone: true },
        }),
      ]);
      leaveAutoApproval = settings ? settings.autoApproval : true;
      leaveToday = todayInTimeZone(organization?.timezone?.trim() || DEFAULT_LEAVE_TIMEZONE);
    } catch {
      leaveAutoApproval = true;
    }
  }

  // 3. Comp-off requests
  const compOffs = skip("comp_off")
    ? []
    : await db.compOffRequest.findMany({
        where: { organizationId, ...scoped("comp_off") },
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
  const regularizations = skip("regularization")
    ? []
    : await db.attendanceRegularizationRequest.findMany({
        where: { organizationId, ...scoped("regularization") },
        include: {
          approvedBy: {
            select: {
              user: { select: { firstName: true, lastName: true } },
            },
          },
        },
        orderBy: { createdAt: "desc" },
      });

  // 5. Employee Documents (plus rejected decision history logs when uploads were reverted/removed)
  const documents = skip("document")
    ? []
    : await db.employeeDocument.findMany({
        where: { organizationId, ...scoped("document") },
        orderBy: { createdAt: "desc" },
      });
  const rejectedDocumentLogs =
    skip("document") || filter.sourceIds !== undefined || !db.auditLog?.findMany
      ? []
      : await db.auditLog.findMany({
          where: {
            organizationId,
            resourceType: PROFILE_DOC_DECISION_RESOURCE_TYPE,
            action: "REJECT",
            ...(filter.membershipId
              ? { resourceId: { startsWith: `${filter.membershipId}:` } }
              : {}),
            ...(filter.since ? { createdAt: { gte: filter.since } } : {}),
          },
          orderBy: { createdAt: "desc" },
        });

  // 6. Profile Change requests
  const profileChanges = skip("profile_change")
    ? []
    : await db.profileChangeRequest.findMany({
        where: { organizationId, ...scoped("profile_change") },
        orderBy: { createdAt: "desc" },
      });

  // 7. Reimbursement claims
  const reimbursements = skip("reimbursement")
    ? []
    : await db.reimbursementClaim.findMany({
        where: { entityId: organizationId, ...scoped("reimbursement") },
        orderBy: { createdAt: "desc" },
      });

  let reimbursementExternal = false;
  if (reimbursements.length > 0) {
    try {
      const settings = await db.reimbursementSettings.findUnique({
        where: { entityId: organizationId },
        select: { source: true },
      });
      reimbursementExternal = settings?.source === "external";
    } catch {
      reimbursementExternal = false;
    }
  }

  // 8. Resignation / Exit case
  const exitCases = skip("resignation")
    ? []
    : await db.exitCase.findMany({
        where: { organizationId, ...scoped("resignation") },
        orderBy: { createdAt: "desc" },
      });

  // 9. Tax Document (Form 16) requests
  const taxDocRequests = skip("form16")
    ? []
    : await db.taxDocumentRequest.findMany({
        where: { organizationId, ...scoped("form16") },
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
      membershipId: sr.membershipId,
      assignedToMembershipId: sr.assignedToMembershipId,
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
    const typeName = lv.leaveType?.name?.trim() || null;
    const requestTypeLabel =
      typeName && !/\bleave\b/i.test(typeName)
        ? `${typeName} Leave`
        : (typeName ?? "Leave Request");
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
      membershipId: lv.membershipId,
      reference: `LV-${lv.id.slice(0, 8).toUpperCase()}`,
      category: "leave",
      categoryLabel: CATEGORY_LABELS.leave,
      requestTypeLabel,
      commonStatus,
      nativeStatus: lv.status,
      displayStatus: lv.status.charAt(0).toUpperCase() + lv.status.slice(1),
      submittedAt: lv.createdAt.toISOString(),
      updatedAt: lv.updatedAt.toISOString(),
      assignedTo: lv.approvedBy
        ? `${lv.approvedBy.user.firstName} ${lv.approvedBy.user.lastName}`.trim()
        : null,
      details: lv.reason,
      leaveDetails: { typeName, startDate: isoDay(lv.startDate), endDate: isoDay(lv.endDate) },
      decisionReason: lv.decisionNote,
      canWithdraw: leaveRequestCanWithdraw(lv, leaveAutoApproval, leaveToday),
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
      membershipId: co.membershipId,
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
      membershipId: reg.membershipId,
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
          : doc.verificationStatus === "withdrawn"
            ? "withdrawn"
            : "pending";

    allItems.push({
      id: `doc_${doc.id}`,
      sourceType: "document",
      sourceId: doc.id,
      membershipId: doc.membershipId,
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
            : doc.verificationStatus === "withdrawn"
              ? "Withdrawn"
              : "Pending Verification",
      submittedAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
      details: `Uploaded document: ${doc.fileName}`,
      decisionReason: doc.rejectionReason,
      canWithdraw: doc.verificationStatus === "pending",
      canReupload: doc.verificationStatus === "rejected",
      hasResponseDocument: false,
      link: "profile?tab=documents",
    });
  }

  const liveRejectedDocIds = new Set(
    documents.filter((doc) => doc.verificationStatus === "rejected").map((doc) => doc.id),
  );
  for (const log of rejectedDocumentLogs) {
    const meta =
      log.metadata && typeof log.metadata === "object" && !Array.isArray(log.metadata)
        ? (log.metadata as Record<string, unknown>)
        : {};
    const documentId = typeof meta.documentId === "string" ? meta.documentId : "";
    const metaMembershipId = typeof meta.membershipId === "string" ? meta.membershipId : "";
    const resourceMembershipId =
      typeof log.resourceId === "string" && log.resourceId.includes(":")
        ? log.resourceId.split(":")[0]
        : "";
    const rowMembershipId = metaMembershipId || resourceMembershipId || filter.membershipId || "";
    if (!rowMembershipId || (documentId && liveRejectedDocIds.has(documentId))) continue;
    const logId = String(log.id);
    const refId = documentId || logId;
    const title = typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : "";
    const fileName =
      typeof meta.fileName === "string" && meta.fileName.trim() ? meta.fileName.trim() : "";
    const reason = typeof meta.reason === "string" ? meta.reason : null;
    const submittedAt =
      typeof meta.submittedAt === "string" && meta.submittedAt.trim()
        ? meta.submittedAt
        : log.createdAt.toISOString();

    allItems.push({
      id: `doc_rejected_${logId}`,
      sourceType: "document",
      sourceId: refId,
      membershipId: rowMembershipId,
      reference: `DOC-${refId.slice(0, 8).toUpperCase()}`,
      category: "document_review",
      categoryLabel: CATEGORY_LABELS.document_review,
      requestTypeLabel: title || "Document Verification",
      commonStatus: "rejected",
      nativeStatus: "rejected",
      displayStatus: "Rejected",
      submittedAt,
      updatedAt: log.createdAt.toISOString(),
      details: fileName ? `Uploaded document: ${fileName}` : log.description,
      decisionReason: reason,
      canWithdraw: false,
      canReupload: false,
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
      membershipId: pc.membershipId,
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
      membershipId: rmb.membershipId,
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
      canWithdraw: reimbursementClaimCanWithdraw(rmb, reimbursementExternal),
      hasResponseDocument: false,
      link: "my-reimbursement",
    });
  }

  // Map resignation / exit
  for (const ec of exitCases) {
    const exitTypeLabel = ec.exitType === "voluntary" ? "Voluntary Exit" : "Offboarding";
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
      membershipId: ec.membershipId,
      reference: `EXT-${ec.id.slice(0, 8).toUpperCase()}`,
      category: "resignation",
      categoryLabel: CATEGORY_LABELS.resignation,
      requestTypeLabel: exitTypeLabel,
      commonStatus,
      nativeStatus: ec.status,
      displayStatus: ec.status.charAt(0).toUpperCase() + ec.status.slice(1),
      submittedAt: ec.createdAt.toISOString(),
      updatedAt: ec.updatedAt.toISOString(),
      details: `Exit type: ${exitTypeLabel}`,
      canWithdraw: false,
      hasResponseDocument: false,
      link: "profile",
    });
  }

  // Map Tax document requests
  for (const tdr of taxDocRequests) {
    const commonStatus: CommonRequestStatus =
      tdr.status === "fulfilled"
        ? "approved"
        : tdr.status === "withdrawn"
          ? "withdrawn"
          : "pending";
    allItems.push({
      id: `tax_${tdr.id}`,
      sourceType: "form16",
      sourceId: tdr.id,
      membershipId: tdr.membershipId,
      reference: `TAX-${tdr.id.slice(0, 8).toUpperCase()}`,
      category: "forms",
      categoryLabel: CATEGORY_LABELS.forms,
      requestTypeLabel: `Form 16 Request (FY ${tdr.financialYear})`,
      commonStatus,
      nativeStatus: tdr.status,
      displayStatus:
        tdr.status === "fulfilled"
          ? "Approved · Fulfilled"
          : tdr.status === "withdrawn"
            ? "Withdrawn"
            : "Pending",
      submittedAt: tdr.requestedAt.toISOString(),
      updatedAt: tdr.updatedAt.toISOString(),
      details: tdr.note,
      canWithdraw: tdr.status === "open",
      hasResponseDocument: tdr.status === "fulfilled",
      link: "payslips",
    });
  }

  return allItems;
};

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
  const allItems = await collectUnifiedRequests({
    organizationId: params.organizationId,
    membershipId: params.membershipId,
  });

  // Counts across all requests
  const counts = {
    all: allItems.length,
    open: allItems.filter((i) => i.commonStatus === "pending" || i.commonStatus === "under_review")
      .length,
    approved: allItems.filter((i) => i.commonStatus === "approved").length,
    rejected: allItems.filter((i) => i.commonStatus === "rejected").length,
    withdrawn: allItems.filter((i) => i.commonStatus === "withdrawn").length,
  };

  for (const item of allItems) {
    item.displayStatus = withCommonStatus(item.commonStatus, item.displayStatus);
  }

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
  const items = filtered
    .slice((page - 1) * limit, page * limit)
    .map(({ assignedToMembershipId: _assignee, ...item }) => item);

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

  const withdrawnError = () => {
    const error = new Error("Requests can only be withdrawn while Pending.");
    (error as unknown as { status: number }).status = 400;
    return error;
  };
  if (existing.status !== "pending") throw withdrawnError();

  const updated = await prisma.$transaction(async (tx) => {
    // Re-check the status in the write so a reviewer picking it up at the same time wins cleanly.
    const claimed = await tx.employeeRequest.updateMany({
      where: { id: requestId, organizationId, status: "pending" },
      data: { status: "withdrawn" },
    });
    if (claimed.count === 0) throw withdrawnError();
    await tx.employeeRequestEvent.create({
      data: {
        requestId,
        action: "withdrawn",
        actorUserId: userId,
        fromStatus: "pending",
        toStatus: "withdrawn",
      },
    });
    return { id: existing.id, reference: existing.reference, status: "withdrawn" as const };
  });

  await reindexRequestSources(organizationId, "service_request", [requestId]);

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
    reviewerPermission: existing.requestType.reviewerPermission,
    requestTypeName: existing.requestType.name,
    assignedToMembershipId: existing.assignedToMembershipId,
    createdAt: existing.createdAt,
  };
  notifyEmployeeRequestWithdrawn(notice, { membershipId, name: actorName });

  return updated;
};

/**
 * Withdraws a pending profile change request owned by the employee without modifying
 * their actual user or employee profile fields.
 */
export const withdrawProfileChangeRequest = async (
  organizationId: string,
  membershipId: string,
  userId: string,
  requestId: string,
) => {
  const existing = await prisma.profileChangeRequest.findFirst({
    where: { id: requestId, organizationId, membershipId },
  });

  if (!existing) throw notFound();

  const withdrawnError = () => {
    const error = new Error("Requests can only be withdrawn while Pending.");
    (error as unknown as { status: number }).status = 400;
    return error;
  };
  if (existing.status !== "pending") throw withdrawnError();

  // Re-check status in the write so a concurrent reviewer decision or duplicate withdrawal fails cleanly.
  const claimed = await prisma.profileChangeRequest.updateMany({
    where: { id: requestId, organizationId, membershipId, status: "pending" },
    data: { status: "cancelled", decidedAt: new Date() },
  });
  if (claimed.count === 0) throw withdrawnError();

  await reindexRequestSources(organizationId, "profile_change", [requestId]);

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
    entityType: "profile_change_request",
    entityId: requestId,
    module: "people_structure",
    feature: "profile_changes",
    description: `Withdrew ${existing.section} profile change request.`,
    metadata: { membershipId, section: existing.section },
  });

  return {
    id: existing.id,
    reference: `PROF-${existing.id.slice(0, 8).toUpperCase()}`,
    status: "withdrawn" as const,
  };
};

/**
 * Withdraws a pending document verification request owned by the employee without deleting
 * the uploaded document record or file.
 */
export const withdrawDocumentRequest = async (
  organizationId: string,
  membershipId: string,
  userId: string,
  documentId: string,
) => {
  const existing = await prisma.employeeDocument.findFirst({
    where: { id: documentId, organizationId, membershipId },
  });

  if (!existing) throw notFound();

  const withdrawnError = () => {
    const error = new Error("Requests can only be withdrawn while Pending.");
    (error as unknown as { status: number }).status = 400;
    return error;
  };
  if (existing.verificationStatus !== "pending") throw withdrawnError();

  await prisma.$transaction(async (tx) => {
    // Re-check status in the write so a concurrent reviewer decision or duplicate withdrawal fails cleanly.
    const claimed = await tx.employeeDocument.updateMany({
      where: { id: documentId, organizationId, membershipId, verificationStatus: "pending" },
      data: { verificationStatus: "withdrawn" },
    });
    if (claimed.count === 0) throw withdrawnError();

    if (existing.documentType === IDENTITY_FILE_TYPE) {
      await tx.employeeIdentityDocument.updateMany({
        where: { documentId, organizationId },
        data: { verificationStatus: "withdrawn" },
      });
      const latestActive = await tx.employeeIdentityDocument.findFirst({
        where: { organizationId, membershipId, verificationStatus: { not: "withdrawn" } },
        orderBy: { createdAt: "desc" },
      });
      await tx.employeeProfile.upsert({
        where: { membershipId },
        create: {
          membershipId,
          identityDocumentType: latestActive?.documentType ?? null,
          governmentId: latestActive?.documentNumber ?? null,
          identityIssuingCountry: latestActive?.issuingCountry ?? null,
          identityExpiresOn: latestActive?.expiresOn ?? null,
          identityVerificationStatus: latestActive?.verificationStatus ?? null,
        },
        update: {
          identityDocumentType: latestActive?.documentType ?? null,
          governmentId: latestActive?.documentNumber ?? null,
          identityIssuingCountry: latestActive?.issuingCountry ?? null,
          identityExpiresOn: latestActive?.expiresOn ?? null,
          identityVerificationStatus: latestActive?.verificationStatus ?? null,
        },
      });
    }
  });

  await reindexRequestSources(organizationId, "document", [documentId]);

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
    entityType: "employee_document",
    entityId: documentId,
    module: "my_space",
    feature: "my_profile",
    description: `Withdrew document verification request for ${existing.title}.`,
    metadata: { membershipId, documentType: existing.documentType, title: existing.title },
  });

  return {
    id: existing.id,
    reference: `DOC-${existing.id.slice(0, 8).toUpperCase()}`,
    status: "withdrawn" as const,
  };
};

type ServiceRequestWithType = Prisma.EmployeeRequestGetPayload<{
  include: { requestType: true };
}>;

type CommentInput = {
  organizationId: string;
  membershipId: string;
  userId: string;
  body: string;
  attachments?: Array<{
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  }>;
  autoApproveSelf?: boolean;
};

const notFound = (message = "Request not found.") => {
  const error = new Error(message);
  (error as unknown as { status: number }).status = 404;
  return error;
};

/**
 * Adds a comment and optional attachments to the employee's own open request.
 */
export const addServiceRequestComment = async (input: CommentInput & { requestId: string }) => {
  const req = await prisma.employeeRequest.findFirst({
    where: {
      id: input.requestId,
      organizationId: input.organizationId,
      membershipId: input.membershipId,
    },
    include: { requestType: true },
  });
  if (!req) throw notFound();
  return postServiceRequestComment(req, input, true);
};

/**
 * Loads a service request the reviewer may act on. Requests outside the reviewer's
 * category or scope are reported as not found so their existence is not revealed.
 */
const loadReviewableRequest = async (
  organizationId: string,
  requestId: string,
  reviewer: ServiceRequestReviewer,
) => {
  const req = await prisma.employeeRequest.findFirst({
    where: { id: requestId, organizationId },
    include: {
      requestType: true,
      decidedBy: { select: { firstName: true, lastName: true } },
      membership: {
        select: { userId: true, departmentId: true, reportsToMembershipId: true },
      },
    },
  });
  if (!req || !canReviewServiceRequest(reviewer.scopes, req.requestType, req.membershipId)) {
    throw notFound();
  }
  return req;
};

const postServiceRequestComment = async (
  req: ServiceRequestWithType,
  input: CommentInput,
  byEmployee: boolean,
) => {
  if (req.status !== "pending" && req.status !== "under_review") {
    const error = new Error("Comments can only be added to open requests.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  const commentBody = normalizeLineBreaks(input.body).trim();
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
      reviewerPermission: req.requestType.reviewerPermission,
      requestTypeName: req.requestType.name,
      assignedToMembershipId: req.assignedToMembershipId,
      createdAt: req.createdAt,
    };
    notifyEmployeeRequestComment(
      notice,
      { membershipId: input.membershipId, name: actorName },
      commentBody,
      byEmployee,
    );

    await writeAuditLog(prisma, {
      organizationId: input.organizationId,
      actorUserId: input.userId,
      actorName,
      action: "service_request.commented",
      entityType: "employee_request",
      entityId: req.id,
      feature: "employee_requests",
      description: `Commented on request ${req.reference}.`,
      metadata: {
        reference: req.reference,
        byEmployee,
        attachments: comment.attachments.length,
      },
    });

    return {
      id: comment.id,
      body: comment.body,
      createdAt: comment.createdAt.toISOString(),
      authorName: actorName,
      attachments: comment.attachments.map((a) => ({
        id: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType,
        fileSize: a.fileSize,
      })),
    };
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

  return readAttachmentFile(organizationId, attachment.request.reference, attachment);
};

/**
 * Downloads a request attachment for a reviewer who can act on that request.
 */
export const downloadServiceRequestAttachmentForReviewer = async (
  organizationId: string,
  requestId: string,
  attachmentId: string,
  reviewer: ServiceRequestReviewer,
) => {
  const req = await loadReviewableRequest(organizationId, requestId, reviewer);
  const attachment = await prisma.employeeRequestAttachment.findFirst({
    where: { id: attachmentId, requestId: req.id },
  });
  if (!attachment) throw notFound("Attachment not found.");
  return readAttachmentFile(organizationId, req.reference, attachment);
};

const readAttachmentFile = async (
  organizationId: string,
  reference: string,
  attachment: { storageKey: string; fileName: string; mimeType: string; fileSize: number },
) => {
  const objectKey = employeeRequestAttachmentObjectKey(
    organizationId,
    reference,
    attachment.storageKey,
  );
  const fileBuffer = await getBlobStorage().getObject(objectKey);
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

  await reindexRequestSources(input.organizationId, "document", [existing.id]);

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

// =========================================================================
// Catalog Management & Approvals Review Services (HRMS-134 & HRMS-135)
// =========================================================================

export type CreateRequestTypeInput = {
  organizationId: string;
  name: string;
  category: ServiceRequestCategory;
  description?: string;
  reviewerPermission?: "hr" | "finance";
  attachmentRequired?: boolean;
  needsAddressedTo?: boolean;
  needsRequiredBy?: boolean;
  needsFinancialYear?: boolean;
  responseDocumentRequired?: boolean;
  allowMultipleOpen?: boolean;
  status?: "active" | "inactive";
  actorUserId?: string;
};

export type UpdateRequestTypeInput = {
  organizationId: string;
  id: string;
  name?: string;
  category?: ServiceRequestCategory;
  description?: string | null;
  reviewerPermission?: "hr" | "finance";
  attachmentRequired?: boolean;
  needsAddressedTo?: boolean;
  needsRequiredBy?: boolean;
  needsFinancialYear?: boolean;
  responseDocumentRequired?: boolean;
  allowMultipleOpen?: boolean;
  status?: "active" | "inactive";
  actorUserId?: string;
};

export const listAllRequestTypes = async (organizationId: string) => {
  await seedDefaultRequestTypes(organizationId);
  const rows = await prisma.employeeRequestType.findMany({
    where: { organizationId },
    include: {
      _count: {
        select: { requests: true },
      },
    },
    orderBy: [{ category: "asc" }, { name: "asc" }],
  });

  // Guarantee uniqueness by name in case of legacy duplicates
  const seen = new Set<string>();
  const uniqueRows = rows.filter((r) => {
    const key = r.name.toLowerCase().trim();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  return uniqueRows.map((r) => ({
    id: r.id,
    name: r.name,
    category: r.category as ServiceRequestCategory,
    categoryLabel: CATEGORY_LABELS[r.category as UnifiedRequestCategory] || r.category,
    description: r.description,
    reviewerPermission: r.reviewerPermission,
    attachmentRequired: r.attachmentRequired,
    needsAddressedTo: r.needsAddressedTo,
    needsRequiredBy: r.needsRequiredBy,
    needsFinancialYear: r.needsFinancialYear,
    responseDocumentRequired: r.responseDocumentRequired,
    allowMultipleOpen: r.allowMultipleOpen,
    status: r.status,
    totalRequestsCount: r._count.requests,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }));
};

export const createRequestType = async (input: CreateRequestTypeInput) => {
  if (!input.name || !input.name.trim()) {
    const error = new Error("Request type name is required.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }
  const category = input.category || "hr_admin";
  const reviewerPermission =
    input.reviewerPermission || (category === "finance" ? "finance" : "hr");

  const created = await prisma.employeeRequestType.create({
    data: {
      organizationId: input.organizationId,
      name: input.name.trim(),
      category,
      description: input.description?.trim() || null,
      reviewerPermission,
      attachmentRequired: Boolean(input.attachmentRequired),
      needsAddressedTo: Boolean(input.needsAddressedTo),
      needsRequiredBy: Boolean(input.needsRequiredBy),
      needsFinancialYear: Boolean(input.needsFinancialYear),
      responseDocumentRequired: Boolean(input.responseDocumentRequired),
      allowMultipleOpen: input.allowMultipleOpen !== false,
      status: input.status || "active",
    },
  });

  if (input.actorUserId) {
    await writeAuditLog(prisma, {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      action: "CREATE",
      entityType: "employee_request_type",
      entityId: created.id,
      updatedValues: created as unknown as Record<string, unknown>,
      description: `Created request type "${created.name}"`,
    });
  }

  return created;
};

export const updateRequestType = async (input: UpdateRequestTypeInput) => {
  const existing = await prisma.employeeRequestType.findFirst({
    where: { id: input.id, organizationId: input.organizationId },
  });
  if (!existing) {
    const error = new Error("Request type not found.");
    (error as unknown as { status: number }).status = 404;
    throw error;
  }

  const updated = await prisma.employeeRequestType.update({
    where: { id: input.id },
    data: {
      name: input.name !== undefined ? input.name.trim() : existing.name,
      category: input.category !== undefined ? input.category : existing.category,
      description:
        input.description !== undefined ? input.description?.trim() || null : existing.description,
      reviewerPermission:
        input.reviewerPermission !== undefined
          ? input.reviewerPermission
          : existing.reviewerPermission,
      attachmentRequired:
        input.attachmentRequired !== undefined
          ? input.attachmentRequired
          : existing.attachmentRequired,
      needsAddressedTo:
        input.needsAddressedTo !== undefined ? input.needsAddressedTo : existing.needsAddressedTo,
      needsRequiredBy:
        input.needsRequiredBy !== undefined ? input.needsRequiredBy : existing.needsRequiredBy,
      needsFinancialYear:
        input.needsFinancialYear !== undefined
          ? input.needsFinancialYear
          : existing.needsFinancialYear,
      responseDocumentRequired:
        input.responseDocumentRequired !== undefined
          ? input.responseDocumentRequired
          : existing.responseDocumentRequired,
      allowMultipleOpen:
        input.allowMultipleOpen !== undefined
          ? input.allowMultipleOpen
          : existing.allowMultipleOpen,
      status: input.status !== undefined ? input.status : existing.status,
    },
  });

  if (input.actorUserId) {
    await writeAuditLog(prisma, {
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      action: "UPDATE",
      entityType: "employee_request_type",
      entityId: updated.id,
      previousValues: existing as unknown as Record<string, unknown>,
      updatedValues: updated as unknown as Record<string, unknown>,
      description: `Updated request type "${updated.name}"`,
    });
  }

  return updated;
};

export const deleteRequestType = async (
  organizationId: string,
  id: string,
  actorUserId?: string,
) => {
  const existing = await prisma.employeeRequestType.findFirst({
    where: { id, organizationId },
    include: { _count: { select: { requests: true } } },
  });
  if (!existing) {
    const error = new Error("Request type not found.");
    (error as unknown as { status: number }).status = 404;
    throw error;
  }

  if (existing._count.requests > 0) {
    const updated = await prisma.employeeRequestType.update({
      where: { id },
      data: { status: "inactive" },
    });
    if (actorUserId) {
      await writeAuditLog(prisma, {
        organizationId,
        actorUserId,
        action: "UPDATE",
        entityType: "employee_request_type",
        entityId: id,
        previousValues: existing as unknown as Record<string, unknown>,
        updatedValues: updated as unknown as Record<string, unknown>,
        description: `Deactivated request type "${existing.name}"`,
      });
    }
    return { deactivated: true };
  }

  await prisma.employeeRequestType.delete({
    where: { id },
  });
  if (actorUserId) {
    await writeAuditLog(prisma, {
      organizationId,
      actorUserId,
      action: "DELETE",
      entityType: "employee_request_type",
      entityId: id,
      previousValues: existing as unknown as Record<string, unknown>,
      description: `Deleted request type "${existing.name}"`,
    });
  }
  return { deleted: true };
};

export type ListServiceRequestsParams = {
  organizationId: string;
  reviewer: ServiceRequestReviewer;
  category?: string;
  status?: string;
  search?: string;
  assignedTo?: string;
  requestTypeId?: string;
  departmentId?: string;
  /** Submitted on or after, YYYY-MM-DD. */
  from?: string;
  /** Submitted on or before, YYYY-MM-DD. */
  to?: string;
  page?: number;
  limit?: number;
  excludeMembershipId?: string;
};

const isIsoDate = (value?: string) => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));

const OPEN_STATUSES = ["pending", "under_review"];

/**
 * Returns requests to the shared queue when their assignee can no longer review them
 * (review permission removed or employment ended). Checked whenever the queue is read.
 */
export const releaseStaleServiceRequestAssignments = async (organizationId: string) => {
  const assigned = await prisma.employeeRequest.findMany({
    where: {
      organizationId,
      status: { in: OPEN_STATUSES },
      assignedToMembershipId: { not: null },
    },
    select: {
      id: true,
      reference: true,
      membershipId: true,
      status: true,
      createdAt: true,
      assignedToMembershipId: true,
      requestType: { select: { name: true, category: true, reviewerPermission: true } },
    },
  });
  if (assigned.length === 0) return 0;

  const assignees = await prisma.membership.findMany({
    where: {
      organizationId,
      id: { in: [...new Set(assigned.map((row) => row.assignedToMembershipId!))] },
    },
    select: { id: true, roleSlug: true, designationId: true, employmentStatus: true },
  });
  const permissionsByAssignee = new Map<string, Set<string>>();
  for (const assignee of assignees) {
    if (assignee.employmentStatus === "exited") continue;
    const granted = await permissionsForMember(organizationId, {
      roleSlug: assignee.roleSlug,
      designationId: assignee.designationId,
    });
    permissionsByAssignee.set(assignee.id, new Set(granted));
  }

  let released = 0;
  for (const row of assigned) {
    const granted = permissionsByAssignee.get(row.assignedToMembershipId!);
    if (granted?.has(reviewPermissionFor(row.requestType))) continue;

    const cleared = await prisma.employeeRequest.updateMany({
      where: { id: row.id, assignedToMembershipId: row.assignedToMembershipId },
      data: { assignedToMembershipId: null },
    });
    if (cleared.count === 0) continue;
    released += 1;

    await reindexRequestSources(organizationId, "service_request", [row.id]);
    await writeAuditLog(prisma, {
      organizationId,
      actorType: "system",
      actorName: "System",
      action: "service_request.unassigned",
      entityType: "employee_request",
      entityId: row.id,
      feature: "employee_requests",
      description: `Returned ${row.reference} to the queue: its reviewer no longer has review access.`,
      metadata: {
        reference: row.reference,
        previousAssigneeMembershipId: row.assignedToMembershipId,
        reason: granted ? "permission_removed" : "assignee_inactive",
      },
    });
  }
  return released;
};

/** Open service requests the reviewer can act on — shared by Approvals and the Overview count. */
export const countReviewableOpenServiceRequests = async (
  organizationId: string,
  reviewer: Pick<ServiceRequestReviewer, "scopes">,
) => {
  const reviewable = reviewableRequestsWhere(reviewer.scopes);
  if (!reviewable) return 0;
  return prisma.employeeRequest.count({
    where: { AND: [{ organizationId, status: { in: OPEN_STATUSES } }, reviewable] },
  });
};

export const listServiceRequestsForApproval = async (params: ListServiceRequestsParams) => {
  const page = Math.max(1, params.page || 1);
  const limit = Math.max(1, Math.min(50, params.limit || 15));
  const reviewable = reviewableRequestsWhere(params.reviewer.scopes);
  if (!reviewable) {
    return {
      items: [],
      counts: { all: 0, hr_admin: 0, finance: 0, forms: 0, other: 0 },
      pagination: { page, limit, total: 0, totalPages: 1 },
      filterOptions: { requestTypes: [], departments: [] },
    };
  }

  await releaseStaleServiceRequestAssignments(params.organizationId);

  // biome-ignore lint/suspicious/noExplicitAny: dynamic Prisma query builder
  const where: any = {
    organizationId: params.organizationId,
    AND: [reviewable],
    ...(params.excludeMembershipId ? { membershipId: { not: params.excludeMembershipId } } : {}),
  };

  if (params.category && params.category !== "all") {
    where.requestType = { category: params.category };
  }
  if (params.requestTypeId) {
    where.requestTypeId = params.requestTypeId;
  }
  if (params.departmentId) {
    where.membership = { departmentId: params.departmentId };
  }
  if (isIsoDate(params.from) || isIsoDate(params.to)) {
    where.createdAt = {
      ...(isIsoDate(params.from) ? { gte: new Date(`${params.from}T00:00:00.000Z`) } : {}),
      ...(isIsoDate(params.to) ? { lte: new Date(`${params.to}T23:59:59.999Z`) } : {}),
    };
  }

  if (!params.status || params.status === "open") {
    where.status = { in: ["pending", "under_review"] };
  } else if (params.status !== "all") {
    where.status = params.status;
  }

  if (params.assignedTo === "me") {
    where.assignedToMembershipId = params.reviewer.membershipId;
  } else if (params.assignedTo === "unassigned") {
    where.assignedToMembershipId = null;
  }

  if (params.search && params.search.trim()) {
    const s = params.search.trim();
    where.OR = [
      { reference: { contains: s } },
      {
        membership: {
          OR: [
            { employeeNumber: { contains: s } },
            { user: { firstName: { contains: s } } },
            { user: { lastName: { contains: s } } },
            { user: { email: { contains: s } } },
          ],
        },
      },
    ];
  }

  const skip = (page - 1) * limit;

  const openBaseWhere = {
    AND: [{ organizationId: params.organizationId, status: { in: OPEN_STATUSES } }, reviewable],
  };

  const [total, openRequests, rows, typeOptions, departmentOptions] = await Promise.all([
    prisma.employeeRequest.count({ where }),
    prisma.employeeRequest.findMany({
      where: openBaseWhere,
      select: {
        id: true,
        requestType: { select: { category: true } },
      },
    }),
    prisma.employeeRequest.findMany({
      where,
      include: {
        requestType: true,
        membership: {
          include: {
            user: { select: { firstName: true, lastName: true, email: true } },
            department: { select: { name: true } },
            designation: { select: { name: true } },
          },
        },
        assignedTo: {
          include: {
            user: { select: { firstName: true, lastName: true } },
          },
        },
        decidedBy: { select: { firstName: true, lastName: true } },
        _count: {
          select: {
            comments: true,
            attachments: true,
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: limit,
    }),
    prisma.employeeRequestType.findMany({
      where: { organizationId: params.organizationId, requests: { some: reviewable } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.department.findMany({
      where: {
        organizationId: params.organizationId,
        memberships: { some: { employeeRequests: { some: reviewable } } },
      },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  const counts = {
    all: openRequests.length,
    hr_admin: openRequests.filter((r) => r.requestType.category === "hr_admin").length,
    finance: openRequests.filter((r) => r.requestType.category === "finance").length,
    forms: openRequests.filter((r) => r.requestType.category === "forms").length,
    other: openRequests.filter((r) => r.requestType.category === "other").length,
  };

  // Open requests nobody but the entity admins can review are flagged for those admins.
  const designated = new Map<string, boolean>();
  const designatedKey = (r: (typeof rows)[number]) =>
    `${r.membershipId}:${reviewPermissionFor(r.requestType)}`;
  await Promise.all(
    rows
      .filter((r) => OPEN_STATUSES.includes(r.status) && !designated.has(designatedKey(r)))
      .map(async (r) => {
        const key = designatedKey(r);
        if (designated.has(key)) return;
        designated.set(key, true);
        designated.set(
          key,
          await hasDesignatedReviewer(params.organizationId, r.membershipId, r.requestType),
        );
      }),
  );

  const now = Date.now();
  const items = rows.map((r) => {
    const ageDays = Math.max(0, Math.floor((now - r.createdAt.getTime()) / (1000 * 60 * 60 * 24)));
    const employeeName = `${r.membership.user.firstName} ${r.membership.user.lastName}`.trim();
    const assignedName = r.assignedTo
      ? `${r.assignedTo.user.firstName} ${r.assignedTo.user.lastName}`.trim()
      : null;
    const deciderName = r.decidedBy
      ? `${r.decidedBy.firstName} ${r.decidedBy.lastName}`.trim()
      : null;

    return {
      id: r.id,
      reference: r.reference,
      status: r.status as CommonRequestStatus,
      category: r.requestType.category as ServiceRequestCategory,
      categoryLabel:
        CATEGORY_LABELS[r.requestType.category as UnifiedRequestCategory] || r.requestType.category,
      requestTypeId: r.requestTypeId,
      requestTypeName: r.requestType.name,
      responseDocumentRequired: r.requestType.responseDocumentRequired,
      details: r.details,
      addressedTo: r.addressedTo,
      requiredBy: r.requiredBy?.toISOString().slice(0, 10) ?? null,
      financialYear: r.financialYear,
      submittedAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
      ageDays,
      commentsCount: r._count.comments,
      attachmentsCount: r._count.attachments,
      isSelfRequest: params.reviewer.membershipId === r.membershipId,
      noReviewerConfigured:
        OPEN_STATUSES.includes(r.status) && designated.get(designatedKey(r)) === false,
      employee: {
        membershipId: r.membershipId,
        name: employeeName || r.membership.user.email,
        employeeNumber: r.membership.employeeNumber,
        department: r.membership.department?.name ?? null,
        designation: r.membership.designation?.name ?? null,
      },
      assignedTo: assignedName
        ? { name: assignedName, membershipId: r.assignedToMembershipId }
        : null,
      decidedBy: deciderName ? { name: deciderName, userId: r.decidedByUserId } : null,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionReason: r.decisionReason,
    };
  });

  return {
    items,
    counts,
    filterOptions: { requestTypes: typeOptions, departments: departmentOptions },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
};

export const getServiceRequestDetailForApproval = async (
  organizationId: string,
  requestId: string,
  reviewer: ServiceRequestReviewer,
) => {
  const viewerMembershipId = reviewer.membershipId;
  const req = await prisma.employeeRequest.findFirst({
    where: { id: requestId, organizationId },
    include: {
      requestType: true,
      membership: {
        include: {
          user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
          department: { select: { name: true } },
          designation: { select: { name: true } },
          reportsTo: {
            include: {
              user: { select: { firstName: true, lastName: true } },
            },
          },
        },
      },
      assignedTo: {
        include: {
          user: { select: { firstName: true, lastName: true } },
        },
      },
      decidedBy: { select: { firstName: true, lastName: true } },
      attachments: {
        orderBy: { createdAt: "asc" },
      },
      comments: {
        include: {
          author: { select: { id: true, firstName: true, lastName: true } },
          attachments: true,
        },
        orderBy: { createdAt: "asc" },
      },
      events: {
        include: {
          actor: { select: { firstName: true, lastName: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!req || !canReviewServiceRequest(reviewer.scopes, req.requestType, req.membershipId)) {
    throw notFound();
  }

  const noReviewerConfigured =
    OPEN_STATUSES.includes(req.status) &&
    !(await hasDesignatedReviewer(organizationId, req.membershipId, req.requestType));
  const downloadUrl = (attachmentId: string) =>
    `/api/org/approvals/service-requests/${req.id}/attachments/${attachmentId}/download`;
  const employeeName = `${req.membership.user.firstName} ${req.membership.user.lastName}`.trim();
  const managerName = req.membership.reportsTo
    ? `${req.membership.reportsTo.user.firstName} ${req.membership.reportsTo.user.lastName}`.trim()
    : null;
  const isSelf = viewerMembershipId === req.membershipId;

  return {
    id: req.id,
    reference: req.reference,
    category: req.requestType.category as ServiceRequestCategory,
    categoryLabel:
      CATEGORY_LABELS[req.requestType.category as UnifiedRequestCategory] ||
      req.requestType.category,
    status: req.status as CommonRequestStatus,
    details: req.details,
    addressedTo: req.addressedTo,
    requiredBy: req.requiredBy?.toISOString().slice(0, 10) ?? null,
    financialYear: req.financialYear,
    submittedAt: req.createdAt.toISOString(),
    updatedAt: req.updatedAt.toISOString(),
    decidedAt: req.decidedAt?.toISOString() ?? null,
    decisionReason: req.decisionReason,
    isSelfRequest: isSelf,
    noReviewerConfigured,
    canStartReview: req.status === "pending",
    canApprove: (req.status === "pending" || req.status === "under_review") && !isSelf,
    canReject: (req.status === "pending" || req.status === "under_review") && !isSelf,
    responseDocumentRequired: req.requestType.responseDocumentRequired,
    requestType: {
      id: req.requestType.id,
      name: req.requestType.name,
      category: req.requestType.category,
      description: req.requestType.description,
      responseDocumentRequired: req.requestType.responseDocumentRequired,
      attachmentRequired: req.requestType.attachmentRequired,
    },
    employee: {
      membershipId: req.membershipId,
      name: employeeName || req.membership.user.email,
      firstName: req.membership.user.firstName,
      lastName: req.membership.user.lastName,
      avatarUrl: req.membership.user.avatarUrl,
      email: req.membership.user.email,
      employeeNumber: req.membership.employeeNumber,
      department: req.membership.department?.name ?? null,
      designation: req.membership.designation?.name ?? null,
      reportingManager: managerName,
      joiningDate: req.membership.joinedOn?.toISOString().slice(0, 10) ?? null,
      employmentStatus: req.membership.employmentStatus,
    },
    assignedTo: req.assignedTo
      ? {
          membershipId: req.assignedToMembershipId,
          name: `${req.assignedTo.user.firstName} ${req.assignedTo.user.lastName}`.trim(),
        }
      : null,
    decidedBy: req.decidedBy
      ? {
          userId: req.decidedByUserId,
          name: `${req.decidedBy.firstName} ${req.decidedBy.lastName}`.trim(),
        }
      : null,
    attachments: req.attachments.map((a) => ({
      id: a.id,
      fileName: a.fileName,
      mimeType: a.mimeType,
      fileSize: a.fileSize,
      kind: a.kind,
      downloadUrl: downloadUrl(a.id),
      createdAt: a.createdAt.toISOString(),
    })),
    comments: req.comments.map((c) => ({
      id: c.id,
      authorName: `${c.author.firstName} ${c.author.lastName}`.trim(),
      body: c.body,
      createdAt: c.createdAt.toISOString(),
      attachments: c.attachments.map((a) => ({
        id: a.id,
        fileName: a.fileName,
        mimeType: a.mimeType,
        fileSize: a.fileSize,
        downloadUrl: downloadUrl(a.id),
      })),
    })),
    timeline: req.events.map((e) => ({
      id: e.id,
      action: e.action,
      actorName: `${e.actor.firstName} ${e.actor.lastName}`.trim(),
      fromStatus: e.fromStatus,
      toStatus: e.toStatus,
      metadata: e.metadata,
      createdAt: e.createdAt.toISOString(),
    })),
  };
};

export const startReviewServiceRequest = async (params: {
  organizationId: string;
  requestId: string;
  reviewer: ServiceRequestReviewer;
}) => {
  const { reviewer } = params;
  const req = await loadReviewableRequest(params.organizationId, params.requestId, reviewer);

  if (req.membershipId === reviewer.membershipId) {
    throw statusError("You cannot review your own request.", 403);
  }
  const alreadyMoved = () =>
    statusError(`This request is already ${req.status.replace("_", " ")}.`, 409);
  if (req.status !== "pending") throw alreadyMoved();

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.employeeRequest.updateMany({
      where: { id: req.id, status: "pending" },
      data: {
        status: "under_review",
        assignedToMembershipId: reviewer.membershipId,
      },
    });
    if (claimed.count === 0) throw await decidedConflict(req.id);

    await tx.employeeRequestEvent.create({
      data: {
        requestId: req.id,
        action: "review_started",
        actorUserId: reviewer.userId,
        fromStatus: "pending",
        toStatus: "under_review",
      },
    });

    await reindexRequestSources(params.organizationId, "service_request", [req.id], tx);
  });

  notifyEmployeeRequestUnderReview(
    requestNotice(params.organizationId, req, "under_review"),
    { membershipId: reviewer.membershipId, name: reviewer.name },
    reviewer.name,
  );

  await writeAuditLog(prisma, {
    organizationId: params.organizationId,
    actorUserId: reviewer.userId,
    action: "service_request.review_started",
    entityType: "employee_request",
    entityId: req.id,
    metadata: { reference: req.reference },
  });

  return { success: true };
};

export const assignServiceRequest = async (params: {
  organizationId: string;
  requestId: string;
  assigneeMembershipId: string;
  reviewer: ServiceRequestReviewer;
}) => {
  const { reviewer } = params;
  const req = await loadReviewableRequest(params.organizationId, params.requestId, reviewer);

  if (!OPEN_STATUSES.includes(req.status)) {
    throw statusError("Cannot assign a decided or withdrawn request.", 409);
  }

  const eligible = await memberCanReviewServiceRequest(
    params.organizationId,
    params.assigneeMembershipId,
    req.requestType,
    { membershipId: req.membershipId, ...req.membership },
  );
  if (!eligible) {
    throw statusError("Assign this request to someone who can review this category.", 400);
  }

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.employeeRequest.updateMany({
      where: { id: req.id, status: { in: OPEN_STATUSES } },
      data: { assignedToMembershipId: params.assigneeMembershipId },
    });
    if (claimed.count === 0) throw await decidedConflict(req.id);

    await tx.employeeRequestEvent.create({
      data: {
        requestId: req.id,
        action: "assigned",
        actorUserId: reviewer.userId,
        metadata: JSON.stringify({ assigneeMembershipId: params.assigneeMembershipId }),
      },
    });

    await reindexRequestSources(params.organizationId, "service_request", [req.id], tx);
  });

  notifyEmployeeRequestAssigned(
    requestNotice(params.organizationId, req, req.status),
    { membershipId: reviewer.membershipId, name: reviewer.name },
    params.assigneeMembershipId,
  );

  await writeAuditLog(prisma, {
    organizationId: params.organizationId,
    actorUserId: reviewer.userId,
    action: "service_request.assigned",
    entityType: "employee_request",
    entityId: req.id,
    metadata: { reference: req.reference, assigneeMembershipId: params.assigneeMembershipId },
  });

  return { success: true };
};

const statusError = (message: string, status: number) => {
  const error = new Error(message);
  (error as unknown as { status: number }).status = status;
  return error;
};

/** Explains why a guarded status change found the request already moved on. */
const decidedConflict = async (requestId: string) => {
  const current = await prisma.employeeRequest.findUnique({
    where: { id: requestId },
    select: { status: true, decidedBy: { select: { firstName: true, lastName: true } } },
  });
  if (current?.status === "withdrawn") {
    return statusError("This request was withdrawn by the employee.", 409);
  }
  if (current?.status === "approved" || current?.status === "rejected") {
    const decider = current.decidedBy
      ? `${current.decidedBy.firstName} ${current.decidedBy.lastName}`.trim()
      : "another reviewer";
    return statusError(`This request was already ${current.status} by ${decider}.`, 409);
  }
  return statusError("This request was updated by someone else. Refresh and try again.", 409);
};

const requestNotice = (
  organizationId: string,
  req: ServiceRequestWithType,
  status: string,
): EmployeeRequestNotice => ({
  id: req.id,
  reference: req.reference,
  organizationId,
  membershipId: req.membershipId,
  requestTypeId: req.requestTypeId,
  status,
  category: req.requestType.category,
  reviewerPermission: req.requestType.reviewerPermission,
  requestTypeName: req.requestType.name,
  assignedToMembershipId: req.assignedToMembershipId,
  createdAt: req.createdAt,
});

export const approveServiceRequest = async (params: {
  organizationId: string;
  requestId: string;
  reviewer: ServiceRequestReviewer;
  comment?: string;
  responseFile?: { fileName: string; mimeType: string; buffer: Buffer };
  allowSelfApproval?: boolean;
}) => {
  const { reviewer } = params;
  const req = await loadReviewableRequest(params.organizationId, params.requestId, reviewer);

  if (!params.allowSelfApproval && req.membershipId === reviewer.membershipId) {
    throw statusError("You cannot approve your own request.", 403);
  }
  if (!OPEN_STATUSES.includes(req.status)) throw await decidedConflict(req.id);

  if (req.requestType.responseDocumentRequired && !params.responseFile) {
    const error = new Error("A response document is required to approve this request type.");
    (error as unknown as { status: number }).status = 400;
    throw error;
  }

  let responseAttachmentId: string | null = null;
  if (params.responseFile) {
    if (!allowedDocumentMime(params.responseFile.mimeType.toLowerCase())) {
      const error = new Error("Response document must be a PDF, DOCX, JPG, or PNG file.");
      (error as unknown as { status: number }).status = 400;
      throw error;
    }
  }

  await prisma.$transaction(async (tx) => {
    // The status check and the write are one statement, so two reviewers cannot both decide.
    const claimed = await tx.employeeRequest.updateMany({
      where: { id: req.id, status: { in: OPEN_STATUSES } },
      data: {
        status: "approved",
        decidedByUserId: reviewer.userId,
        decidedAt: new Date(),
      },
    });
    if (claimed.count === 0) throw await decidedConflict(req.id);

    if (params.responseFile) {
      const attachmentId = randomUUID();
      const ext =
        params.responseFile.mimeType === "application/pdf"
          ? "pdf"
          : params.responseFile.mimeType.includes("wordprocessingml")
            ? "docx"
            : params.responseFile.mimeType === "image/png"
              ? "png"
              : "jpg";
      const storageKey = `${attachmentId}.${ext}`;
      const objectKey = employeeRequestAttachmentObjectKey(
        params.organizationId,
        req.reference,
        storageKey,
      );

      const storage = getBlobStorage();
      await storage.putObject(objectKey, params.responseFile.buffer, params.responseFile.mimeType);

      const att = await tx.employeeRequestAttachment.create({
        data: {
          id: attachmentId,
          requestId: req.id,
          kind: "response",
          fileName: params.responseFile.fileName,
          mimeType: params.responseFile.mimeType,
          fileSize: params.responseFile.buffer.length,
          storageKey,
          uploadedByUserId: reviewer.userId,
        },
      });
      responseAttachmentId = att.id;
    }

    if (params.comment && params.comment.trim()) {
      await tx.employeeRequestComment.create({
        data: {
          requestId: req.id,
          authorUserId: reviewer.userId,
          body: params.comment.trim(),
        },
      });
    }

    await tx.employeeRequestEvent.create({
      data: {
        requestId: req.id,
        action: "approved",
        actorUserId: reviewer.userId,
        fromStatus: req.status,
        toStatus: "approved",
        metadata: responseAttachmentId ? JSON.stringify({ responseAttachmentId }) : null,
      },
    });

    await reindexRequestSources(params.organizationId, "service_request", [req.id], tx);
  });

  notifyEmployeeRequestApproved(
    requestNotice(params.organizationId, req, "approved"),
    { membershipId: reviewer.membershipId, name: reviewer.name },
    Boolean(responseAttachmentId),
  );

  await writeAuditLog(prisma, {
    organizationId: params.organizationId,
    actorUserId: reviewer.userId,
    action: "service_request.approved",
    entityType: "employee_request",
    entityId: req.id,
    metadata: {
      reference: req.reference,
      hasResponseDocument: Boolean(responseAttachmentId),
    },
  });

  return { success: true };
};

export const rejectServiceRequest = async (params: {
  organizationId: string;
  requestId: string;
  reviewer: ServiceRequestReviewer;
  reason: string;
  allowSelfApproval?: boolean;
}) => {
  const { reviewer } = params;
  const req = await loadReviewableRequest(params.organizationId, params.requestId, reviewer);

  if (!params.allowSelfApproval && req.membershipId === reviewer.membershipId) {
    throw statusError("You cannot reject your own request.", 403);
  }
  if (!OPEN_STATUSES.includes(req.status)) throw await decidedConflict(req.id);

  if (!params.reason || !params.reason.trim()) {
    throw statusError("Rejection reason is required.", 400);
  }

  const cleanReason = params.reason.trim();

  await prisma.$transaction(async (tx) => {
    const claimed = await tx.employeeRequest.updateMany({
      where: { id: req.id, status: { in: OPEN_STATUSES } },
      data: {
        status: "rejected",
        decidedByUserId: reviewer.userId,
        decidedAt: new Date(),
        decisionReason: cleanReason,
      },
    });
    if (claimed.count === 0) throw await decidedConflict(req.id);

    await tx.employeeRequestEvent.create({
      data: {
        requestId: req.id,
        action: "rejected",
        actorUserId: reviewer.userId,
        fromStatus: req.status,
        toStatus: "rejected",
        metadata: JSON.stringify({ reason: cleanReason }),
      },
    });

    await reindexRequestSources(params.organizationId, "service_request", [req.id], tx);
  });

  notifyEmployeeRequestRejected(
    requestNotice(params.organizationId, req, "rejected"),
    { membershipId: reviewer.membershipId, name: reviewer.name },
    cleanReason,
  );

  await writeAuditLog(prisma, {
    organizationId: params.organizationId,
    actorUserId: reviewer.userId,
    action: "service_request.rejected",
    entityType: "employee_request",
    entityId: req.id,
    metadata: {
      reference: req.reference,
      reason: cleanReason,
    },
  });

  return { success: true };
};

/**
 * Adds a reviewer comment (visible to the employee) to an open request the reviewer can act on.
 */
export const addReviewerServiceRequestComment = async (params: {
  organizationId: string;
  requestId: string;
  reviewer: ServiceRequestReviewer;
  body: string;
  attachments?: Array<{ fileName: string; mimeType: string; buffer: Buffer }>;
}) => {
  const req = await loadReviewableRequest(params.organizationId, params.requestId, params.reviewer);
  return postServiceRequestComment(
    req,
    {
      organizationId: params.organizationId,
      membershipId: params.reviewer.membershipId,
      userId: params.reviewer.userId,
      body: params.body,
      attachments: params.attachments,
    },
    false,
  );
};
