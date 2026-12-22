import {
  loadMemberRecipient,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { reviewPermissionFor } from "../../employees/request-review-access.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { formatDay, personName } from "./format.js";

export type EmployeeRequestNotice = {
  id: string;
  reference: string;
  organizationId: string;
  membershipId: string;
  requestTypeId: string;
  status: string;
  category: string;
  /** Request type routing for forms ("hr" | "finance"); other categories route by category. */
  reviewerPermission?: string | null;
  requestTypeName: string;
  subject?: string | null;
  description?: string | null;
  assignedToMembershipId?: string | null;
  createdAt: Date;
};

const reviewerAudience = (req: EmployeeRequestNotice) =>
  resolveSubjectAudience(prisma, {
    organizationId: req.organizationId,
    subjectMembershipId: req.membershipId,
    permissions: [reviewPermissionFor(req)],
    includeManager: false,
    includeDepartmentHead: false,
  }).then((audience) =>
    audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    ),
  );

type Actor = { membershipId: string | null; name: string | null };

const employeeLink = (req: EmployeeRequestNotice) => `my-requests?id=${req.id}`;
const reviewerLink = (req: EmployeeRequestNotice) =>
  `approvals?pane=service-requests&request=${req.id}`;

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

    const reviewers = await reviewerAudience(req);
    if (!reviewers.length) return;

    const employeeName = personName(subject.user);

    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.submitted",
      eventKey: `employee_request.submitted:${req.id}:${req.createdAt.getTime()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: reviewerLink(req),
      recipients: reviewers,
      emailTemplate: "serviceRequestSubmitted",
      emailVars: {
        heading: "New service request submitted",
        description: `${employeeName} has submitted a service request for your approval.`,
        employeeName,
        requestType: req.requestTypeName,
        requestSubject: req.subject?.trim() || req.reference,
        requestedOn: formatDay(req.createdAt),
        ...(req.description?.trim() ? { requestDescription: req.description.trim() } : {}),
        ctaLabel: "Review request",
        footnote: "This notification has been sent to you for review and necessary action.",
      },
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
        recipients = await reviewerAudience(req);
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
      linkPath: isByEmployee ? reviewerLink(req) : employeeLink(req),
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
      emailTemplate: "serviceRequestApproved",
      emailVars: {
        heading: "Service Request Approved",
        description: `Your service request for ${req.requestTypeName} has been approved.${docNote}`,
        requestType: req.requestTypeName,
        requestNumber: req.reference,
        ...(req.subject?.trim() && req.subject.trim() !== req.reference
          ? { requestSubject: req.subject.trim() }
          : {}),
        requestStatus: "Approved",
        ctaLabel: "View request",
        footnote: "This is an automated notification regarding your service request.",
      },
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
      emailTemplate: "serviceRequestRejected",
      emailVars: {
        heading: "Service Request Rejected",
        description: `Your service request for ${req.requestTypeName} has been reviewed and rejected. Please check the details below.`,
        requestType: req.requestTypeName,
        requestNumber: req.reference,
        ...(req.subject?.trim() && req.subject.trim() !== req.reference
          ? { requestSubject: req.subject.trim() }
          : {}),
        requestStatus: "Rejected",
        ...(reason?.trim() ? { reasonForRejection: reason.trim() } : {}),
        ctaLabel: "View request",
        footnote: "This is an automated notification regarding your service request.",
      },
      content: () => ({
        title: `Request Rejected: ${req.requestTypeName} (${req.reference})`,
        body: `Your request for ${req.requestTypeName} was not approved.${reasonNote}`,
        ctaLabel: "View request",
      }),
    });
  });

/**
 * Notifies the reviewer a request is assigned to.
 */
export const notifyEmployeeRequestAssigned = (
  req: EmployeeRequestNotice,
  actor: Actor,
  assigneeMembershipId: string,
) =>
  notifyAfter("employee_request.assigned", async () => {
    const assignee = await loadMemberRecipient(prisma, req.organizationId, assigneeMembershipId);
    if (!assignee) return;

    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.assigned",
      eventKey: `employee_request.assigned:${req.id}:${assigneeMembershipId}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: reviewerLink(req),
      recipients: [assignee],
      content: () => ({
        title: `Request assigned to you: ${req.requestTypeName} (${req.reference})`,
        body: `${actor.name || "A reviewer"} assigned ${req.reference} to you.`,
        ctaLabel: "Review request",
      }),
    });
  });

/**
 * Notifies the assignee when an employee withdraws their request, or every eligible
 * reviewer while it is still unassigned.
 */
export const notifyEmployeeRequestWithdrawn = (req: EmployeeRequestNotice, actor: Actor) =>
  notifyAfter("employee_request.withdrawn", async () => {
    const assigned = req.assignedToMembershipId
      ? await loadMemberRecipient(prisma, req.organizationId, req.assignedToMembershipId)
      : null;
    const recipients = assigned ? [assigned] : await reviewerAudience(req);
    if (!recipients.length) return;

    await notifySafely({
      organizationId: req.organizationId,
      type: "employee_request.withdrawn",
      eventKey: `employee_request.withdrawn:${req.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "employee_request",
      entityId: req.id,
      linkPath: reviewerLink(req),
      recipients,
      emailTemplate: "serviceRequestWithdrawn",
      emailVars: {
        heading: "Service Request Withdrawn",
        description: `${actor.name || "Employee"} has withdrawn their service request for ${req.requestTypeName}. No further action is required.`,
        employeeName: actor.name || "Employee",
        requestType: req.requestTypeName,
        requestNumber: req.reference,
        requestStatus: "Withdrawn",
        ctaLabel: "View request",
        footnote: "This is an automated notification regarding a withdrawn service request.",
      },
      content: () => ({
        title: `Request Withdrawn: ${req.requestTypeName} (${req.reference})`,
        body: `${actor.name || "Employee"} withdrew the request for ${req.requestTypeName}.`,
        ctaLabel: "View request",
      }),
    });
  });
