import {
  loadMemberRecipient,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { dayCountLabel, formatDay, personName, withNote } from "./format.js";

export type CompOffRequestNotice = {
  id: string;
  organizationId: string;
  membershipId: string;
  workDate: Date;
  createdAt?: Date;
  amount: string;
  status: string;
  reason: string;
  membership?: {
    user: { firstName: string; lastName: string; email: string } | null;
  } | null;
};

export const notifyCompOffRequested = (request: CompOffRequestNotice) =>
  notifyAfter("comp_off.requested", async () => {
    const audience = await resolveSubjectAudience(prisma, {
      organizationId: request.organizationId,
      subjectMembershipId: request.membershipId,
      permissions: ["leave.approve"],
    });
    const canReview = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    const employeeName = personName(request.membership?.user);
    await notifySafely({
      organizationId: request.organizationId,
      type: "comp_off.requested",
      eventKey: `comp_off.requested:${request.id}`,
      actorMembershipId: request.membershipId,
      entityType: "comp_off_request",
      entityId: request.id,
      linkPath: "approvals?pane=comp-off",
      recipients: canReview,
      emailTemplate: "compOffSubmitted",
      emailVars: {
        heading: "New Comp-Off Request Submitted",
        description: `${employeeName} has submitted a Compensatory off request for your approval.`,
        employeeName,
        workedOn: formatDay(request.workDate),
        requestedCompOffDate: formatDay(request.createdAt ?? new Date()),
        ctaLabel: "Review request",
        footnote: "This notification has been sent to you for review and necessary action.",
      },
      content: () => ({
        title: `${employeeName} requested comp off`,
        body: withNote(
          `${dayCountLabel(request.amount)} for working on ${formatDay(request.workDate)}.`,
          "Reason",
          request.reason,
        ),
        emailBody: `${dayCountLabel(request.amount)} for working on ${formatDay(request.workDate)}.`,
        ctaLabel: "Review request",
      }),
    });
  });

export const notifyCompOffDecision = (
  request: CompOffRequestNotice & { expiresOn?: Date | null },
  actor: { membershipId: string | null; name: string | null },
  note?: string | null,
) =>
  notifyAfter(`comp_off.${request.status}`, async () => {
    if (request.status !== "approved" && request.status !== "rejected") return;
    const employee = await loadMemberRecipient(
      prisma,
      request.organizationId,
      request.membershipId,
    );
    if (!employee) return;
    const validity =
      request.status === "approved" && request.expiresOn
        ? ` Use it by ${formatDay(request.expiresOn)}.`
        : "";
    await notifySafely({
      organizationId: request.organizationId,
      type: `comp_off.${request.status}`,
      eventKey: `comp_off.${request.status}:${request.id}`,
      actorMembershipId: actor.membershipId,
      entityType: "comp_off_request",
      entityId: request.id,
      linkPath: "time-leave?pane=comp-off",
      recipients: [employee],
      emailTemplate: request.status === "approved" ? "compOffApproved" : "compOffRejected",
      emailVars:
        request.status === "approved"
          ? {
              heading: "Comp-Off Request Approved",
              description: "Your Comp-Off request has been approved. View the details below.",
              workedOn: formatDay(request.workDate),
              approvedCompOff: dayCountLabel(request.amount),
              ...(actor.name?.trim() ? { approvedBy: actor.name.trim() } : {}),
              ...(request.expiresOn ? { validUntil: formatDay(request.expiresOn) } : {}),
              ctaLabel: "View comp off",
              footnote: "This is an automated notification regarding your Comp-Off request.",
            }
          : {
              heading: "Comp-Off Request Rejected",
              description:
                "Your Comp-Off request has been reviewed and rejected. Please check the details below.",
              workedOn: formatDay(request.workDate),
              requestedCompOff: dayCountLabel(request.amount),
              ...(actor.name?.trim() ? { rejectedBy: actor.name.trim() } : {}),
              ...(note?.trim() ? { reasonForRejection: note.trim() } : {}),
              ctaLabel: "View comp off",
              footnote: "This is an automated notification regarding your Comp-Off request.",
            },
      content: () => ({
        title: `Your comp-off request was ${request.status}`,
        body: withNote(
          `${dayCountLabel(request.amount)} for ${formatDay(request.workDate)} was ${request.status}${actor.name ? ` by ${actor.name}` : ""}.${validity}`,
          "Note",
          note,
        ),
        ctaLabel: "View comp off",
      }),
    });
  });
