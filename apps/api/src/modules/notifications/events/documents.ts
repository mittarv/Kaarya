import { documentTypeLabel } from "../../../lib/employee-documents.js";
import {
  loadMemberRecipient,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { personName, withNote } from "./format.js";

export type EmployeeDocumentNotice = {
  id: string;
  createdAt: Date;
  organizationId: string;
  membershipId: string;
  title: string;
  documentType: string;
  verificationStatus: string;
};

type Actor = { membershipId: string | null; name: string | null };

/**
 * Tells administrators and document reviewers that an employee uploaded or updated a
 * document, whether or not it still needs their approval.
 */
export const notifyDocumentUploaded = (
  doc: EmployeeDocumentNotice,
  actor: Actor,
  action: "added" | "updated" = "added",
) =>
  notifyAfter("document.uploaded", async () => {
    const subject = await prisma.membership.findFirst({
      where: { id: doc.membershipId, organizationId: doc.organizationId },
      select: {
        id: true,
        userId: true,
        user: { select: { firstName: true, lastName: true, email: true } },
      },
    });
    if (!subject) return;

    const audience = await resolveSubjectAudience(prisma, {
      organizationId: doc.organizationId,
      subjectMembershipId: doc.membershipId,
      permissions: ["documents.verify"],
      includeManager: false,
      includeDepartmentHead: false,
    });
    const reviewers = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    if (!reviewers.length) return;

    const employeeName = personName(subject.user);
    const docLabel = documentTypeLabel(doc.documentType);
    const needsReview = doc.verificationStatus === "pending";
    const linkPath = needsReview ? "approvals?pane=documents" : `people/${subject.userId}`;
    const title = `${employeeName} ${action} a document`;
    const body = `${employeeName} ${action} "${doc.title}" (${docLabel}). ${needsReview ? "Awaiting review." : "No approval needed."}`;

    await notifySafely({
      organizationId: doc.organizationId,
      type: "document.uploaded",
      eventKey: `document.uploaded:${doc.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_document",
      entityId: doc.id,
      linkPath,
      recipients: reviewers,
      emailTemplate: needsReview ? "requestPending" : "requestApproved",
      emailVars: {
        badge: "PROFILE DOCUMENT",
        heading: needsReview
          ? "Profile Document Upload Request"
          : `Profile Document ${action === "added" ? "Added" : "Updated"}`,
        description: needsReview
          ? `${employeeName} ${action} a document in their profile. Please review it.`
          : `${employeeName} ${action} a document in their profile. It does not need your approval.`,
        employeeName,
        documentName: doc.title,
        documentType: docLabel,
        ...(needsReview
          ? { footnote: "This notification has been sent to you for review and necessary action." }
          : {}),
      },
      content: () => ({
        title,
        body,
        ctaLabel: needsReview ? "Review document" : "View employee",
      }),
    });

    const reviewerUserIds = await prisma.membership.findMany({
      where: { id: { in: reviewers.map((r) => r.membershipId) } },
      select: { userId: true },
    });
    if (reviewerUserIds.length) {
      await prisma.appNotification.createMany({
        data: reviewerUserIds.map((r) => ({
          organizationId: doc.organizationId,
          userId: r.userId,
          title,
          body,
        })),
        skipDuplicates: true,
      });
    }
  });

/**
 * Notifies the employee when their document has been approved or rejected by a reviewer.
 */
export const notifyDocumentDecision = (
  doc: EmployeeDocumentNotice,
  decision: "approved" | "rejected",
  actor: Actor,
  reason?: string | null,
) =>
  notifyAfter(`document.${decision}`, async () => {
    const employee = await loadMemberRecipient(prisma, doc.organizationId, doc.membershipId);
    if (!employee) return;

    const approved = decision === "approved";
    const title = approved ? "Document approved" : "Document rejected";
    const baseBody = approved
      ? `Your document "${doc.title}" was approved.`
      : `Your document "${doc.title}" was rejected. Please upload a valid document.`;
    const body = approved ? baseBody : withNote(baseBody, "Reason", reason);

    await notifySafely({
      organizationId: doc.organizationId,
      type: `document.${decision}`,
      eventKey: `document.${decision}:${doc.id}:${doc.createdAt.getTime()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_document",
      entityId: doc.id,
      linkPath: "profile",
      recipients: [employee],
      email: () => true,
      emailTemplate: approved ? "requestApproved" : "requestRejected",
      emailVars: {
        badge: "PROFILE DOCUMENT",
        heading: title,
        description: approved
          ? "Your document was approved."
          : "Your document was rejected. Please upload a valid document.",
        documentName: doc.title,
        documentType: documentTypeLabel(doc.documentType),
        ...(approved
          ? { approvedBy: actor.name ?? "" }
          : { rejectedBy: actor.name ?? "", reasonForRejection: reason?.trim() ?? "" }),
      },
      content: () => ({
        title,
        body,
        ctaLabel: approved ? "View profile" : "Upload document",
      }),
    });

    const subject = await prisma.membership.findFirst({
      where: { id: doc.membershipId, organizationId: doc.organizationId },
      select: { userId: true },
    });
    if (subject?.userId) {
      await prisma.appNotification.create({
        data: {
          organizationId: doc.organizationId,
          userId: subject.userId,
          title,
          body,
        },
      });
    }
  });
