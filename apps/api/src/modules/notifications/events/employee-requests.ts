import {
  loadMemberRecipient,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { personName } from "./format.js";

export type EmployeeRequestNotice = {
  id: string;
  reference: string;
  organizationId: string;
  membershipId: string;
  requestTypeId: string;
  status: string;
  category: string;
  requestTypeName: string;
  assignedToMembershipId?: string | null;
  createdAt: Date;
};

type Actor = { membershipId: string | null; name: string | null };

/**
 * Notifies reviewers when an employee submits a new service request.
 */
export const notifyEmployeeRequestSubmitted = (req: EmployeeRequestNotice, actor: Actor) =>
  notifyAfter("employee_request.submitted", async () => {
    const subject = await prisma.membership.findFirst({
      where: { id: req.membershipId, organizationId: req.organizationId },
      select: {
        id: true,
        userId: true,
        user: { select: { firstName: true, lastName: true, email: true } },
      },
    });
    if (!subject) return;

    const reqPermissions =
      req.category === "finance"
        ? (["payroll.manage", "reimbursement.review"] as const)
        : (["people.edit", "documents.verify"] as const);

    const audience = await resolveSubjectAudience(prisma, {
      organizationId: req.organizationId,
      subjectMembershipId: req.membershipId,
      permissions: reqPermissions as unknown as string[],
      includeManager: false,
      includeDepartmentHead: false,
    });

    const reviewers = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    if (!reviewers.length) return;

    const employeeName = personName(subject.user);
    const linkPath = `my-requests?id=${req.id}`;

    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.submitted",
      eventKey: `employee_request.submitted:${req.id}:${req.createdAt.getTime()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath,
      recipients: reviewers,
      content: () => ({
        title: `New Request: ${req.requestTypeName} (${req.reference})`,
        body: `${employeeName} submitted a new request for ${req.requestTypeName}.`,
        ctaLabel: "View request",
      }),
    });
  });

/**
 * Notifies the employee when a reviewer starts reviewing their request.
 */
export const notifyEmployeeRequestUnderReview = (
  req: EmployeeRequestNotice,
  actor: Actor,
  reviewerName: string,
) =>
  notifyAfter("employee_request.under_review", async () => {
    const employee = await loadMemberRecipient(prisma, req.organizationId, req.membershipId);
    if (!employee) return;

    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.under_review",
      eventKey: `employee_request.under_review:${req.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: `my-requests?id=${req.id}`,
      recipients: [employee],
      content: () => ({
        title: `Request Under Review: ${req.requestTypeName} (${req.reference})`,
        body: `${reviewerName} is now reviewing your request for ${req.requestTypeName}.`,
        ctaLabel: "View request",
      }),
    });
  });

/**
 * Notifies the counterparty when a comment is added to an employee request.
 */
export const notifyEmployeeRequestComment = (
  req: EmployeeRequestNotice,
  actor: Actor,
  commentBody: string,
  isByEmployee: boolean,
) =>
  notifyAfter("employee_request.commented", async () => {
    let recipients = [];

    if (isByEmployee) {
      if (req.assignedToMembershipId) {
        const assigned = await loadMemberRecipient(
          prisma,
          req.organizationId,
          req.assignedToMembershipId,
        );
        if (assigned) recipients.push(assigned);
      } else {
        const reqPermissions =
          req.category === "finance"
            ? (["payroll.manage", "reimbursement.review"] as const)
            : (["people.edit", "documents.verify"] as const);

        const audience = await resolveSubjectAudience(prisma, {
          organizationId: req.organizationId,
          subjectMembershipId: req.membershipId,
          permissions: reqPermissions as unknown as string[],
          includeManager: false,
          includeDepartmentHead: false,
        });
        recipients = audience.filter(
          (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
        );
      }
    } else {
      const employee = await loadMemberRecipient(prisma, req.organizationId, req.membershipId);
      if (employee) recipients.push(employee);
    }

    if (!recipients.length) return;

    const authorName = actor.name || "A user";
    const snippet =
      commentBody.length > 100 ? `${commentBody.slice(0, 97).trim()}...` : commentBody;

    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.commented",
      eventKey: `employee_request.commented:${req.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: `my-requests?id=${req.id}`,
      recipients,
      content: () => ({
        title: `New comment on ${req.requestTypeName} (${req.reference})`,
        body: `${authorName}: "${snippet}"`,
        ctaLabel: "View comment",
      }),
    });
  });

/**
 * Notifies the employee when their request is approved.
 */
export const notifyEmployeeRequestApproved = (
  req: EmployeeRequestNotice,
  actor: Actor,
  hasResponseDoc: boolean,
) =>
  notifyAfter("employee_request.approved", async () => {
    const employee = await loadMemberRecipient(prisma, req.organizationId, req.membershipId);
    if (!employee) return;

    const docNote = hasResponseDoc ? " Your response document is ready for download." : "";
    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.approved",
      eventKey: `employee_request.approved:${req.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: `my-requests?id=${req.id}`,
      recipients: [employee],
      content: () => ({
        title: `Request Approved: ${req.requestTypeName} (${req.reference})`,
        body: `Your request for ${req.requestTypeName} has been approved.${docNote}`,
        ctaLabel: "View request",
      }),
    });
  });

/**
 * Notifies the employee when their request is rejected.
 */
export const notifyEmployeeRequestRejected = (
  req: EmployeeRequestNotice,
  actor: Actor,
  reason?: string | null,
) =>
  notifyAfter("employee_request.rejected", async () => {
    const employee = await loadMemberRecipient(prisma, req.organizationId, req.membershipId);
    if (!employee) return;

    const reasonNote = reason ? ` Reason: ${reason}` : "";
    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.rejected",
      eventKey: `employee_request.rejected:${req.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: `my-requests?id=${req.id}`,
      recipients: [employee],
      content: () => ({
        title: `Request Rejected: ${req.requestTypeName} (${req.reference})`,
        body: `Your request for ${req.requestTypeName} was not approved.${reasonNote}`,
        ctaLabel: "View request",
      }),
    });
  });

/**
 * Notifies the assigned reviewer when an employee withdraws their request.
 */
export const notifyEmployeeRequestWithdrawn = (req: EmployeeRequestNotice, actor: Actor) =>
  notifyAfter("employee_request.withdrawn", async () => {
    if (!req.assignedToMembershipId) return;

    const assigned = await loadMemberRecipient(
      prisma,
      req.organizationId,
      req.assignedToMembershipId,
    );
    if (!assigned) return;

    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.withdrawn",
      eventKey: `employee_request.withdrawn:${req.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: `my-requests?id=${req.id}`,
      recipients: [assigned],
      content: () => ({
        title: `Request Withdrawn: ${req.requestTypeName} (${req.reference})`,
        body: `${actor.name || "Employee"} withdrew the request for ${req.requestTypeName}.`,
        ctaLabel: "View request",
      }),
    });
  });
