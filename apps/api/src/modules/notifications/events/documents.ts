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
};

type Actor = { membershipId: string | null; name: string | null };

/**
 * Notifies administrators and reviewers who have permission to manage employee
 * documents that an employee uploaded a document awaiting review.
 */
export const notifyDocumentUploaded = (doc: EmployeeDocumentNotice, actor: Actor) =>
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
    const linkPath = "approvals?pane=documents";

    await notifySafely({
      organizationId: doc.organizationId,
      type: "document.uploaded",
      eventKey: `document.uploaded:${doc.id}:${doc.createdAt.getTime()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_document",
      entityId: doc.id,
      linkPath,
      recipients: reviewers,
      content: () => ({
        title: `${employeeName} added a document`,
        body: `${employeeName} uploaded "${doc.title}" (${docLabel}). Awaiting review.`,
        ctaLabel: "Review document",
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
          title: `${employeeName} added a document`,
          body: `${employeeName} uploaded "${doc.title}" (${docLabel}). Awaiting review.`,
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
