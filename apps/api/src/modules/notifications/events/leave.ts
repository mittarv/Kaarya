import {
  loadMemberRecipient,
  resolveSubjectAudience,
  type NotificationRecipient,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { dayCountLabel, formatDay, formatRange, personName, withNote } from "./format.js";

export type LeaveRequestNotice = {
  id: string;
  organizationId: string;
  membershipId: string;
  startDate: Date;
  endDate: Date;
  createdAt?: Date;
  dayCount: string;
  reason?: string | null;
  leaveType?: { name: string } | null;
  membership?: {
    user: { firstName: string; lastName: string; email: string } | null;
  } | null;
};

const LEAVE_AUDIENCE_PERMISSIONS = ["leave.approve", "leave.edit"] as const;

const summary = (request: LeaveRequestNotice) =>
  `${request.leaveType?.name ?? "Leave"} · ${formatRange(request.startDate, request.endDate)} (${dayCountLabel(request.dayCount)})`;

/** Approvers land on the queue; editors on team leave; managers without leave access get no link. */
const audienceLink = (recipient: NotificationRecipient) => {
  if (recipient.reason === "admin" || recipient.permissions.includes("leave.approve")) {
    return "leave?tab=approvals";
  }
  if (recipient.permissions.includes("leave.edit")) return "leave?tab=team-leave";
  return null;
};

/** The employee's own calendar, opened on the leave's first day; it marks leave days. */
export const myLeaveLink = (request: Pick<LeaveRequestNotice, "startDate">) =>
  `time-leave?date=${request.startDate.toISOString().slice(0, 10)}`;

const loadAudience = (request: LeaveRequestNotice) =>
  resolveSubjectAudience(prisma, {
    organizationId: request.organizationId,
    subjectMembershipId: request.membershipId,
    permissions: [...LEAVE_AUDIENCE_PERMISSIONS],
  });

/** Sends one notification per distinct link so each recipient's button goes somewhere they can open. */
const notifyAudience = async (
  request: LeaveRequestNotice,
  args: {
    type: string;
    eventKey: string;
    actorMembershipId: string | null;
    recipients: NotificationRecipient[];
    title: (recipient: NotificationRecipient) => string;
    body: string;
    email?: (recipient: NotificationRecipient) => boolean;
    emailTemplate?:
      | "announcement"
      | "leaveRecorded"
      | "leaveRejected"
      | "leaveWithdrawn"
      | "leaveSubmitted";
    emailVars?: Record<string, string>;
    ctaLabel?: string;
    link?: (recipient: NotificationRecipient) => string | null;
  },
) => {
  const byLink = new Map<string | null, NotificationRecipient[]>();
  for (const recipient of args.recipients) {
    const link = (args.link ?? audienceLink)(recipient);
    byLink.set(link, [...(byLink.get(link) ?? []), recipient]);
  }
  for (const [linkPath, recipients] of byLink) {
    await notifySafely({
      organizationId: request.organizationId,
      type: args.type,
      eventKey: args.eventKey,
      actorMembershipId: args.actorMembershipId,
      entityType: "leave_request",
      entityId: request.id,
      linkPath,
      recipients,
      email: args.email,
      ...(args.emailTemplate ? { emailTemplate: args.emailTemplate } : {}),
      ...(args.emailVars ? { emailVars: args.emailVars } : {}),
      content: (recipient) => ({
        title: args.title(recipient),
        body: args.body,
        ctaLabel:
          args.ctaLabel ?? (linkPath === "leave?tab=approvals" ? "Review request" : "Open Kaarya"),
      }),
    });
  }
};

export const notifyLeaveSubmitted = (
  request: LeaveRequestNotice,
  actor: { membershipId: string | null; name: string | null },
) =>
  notifyAfter("leave.submitted", async () => {
    const employeeName = personName(request.membership?.user);
    const onBehalf = actor.membershipId !== request.membershipId;
    const audience = await loadAudience(request);

    await notifyAudience(request, {
      type: "leave.submitted",
      eventKey: `leave.submitted:${request.id}`,
      actorMembershipId: actor.membershipId,
      recipients: audience,
      title: (recipient) =>
        recipient.reason === "admin" || recipient.permissions.includes("leave.approve")
          ? `${employeeName} requested leave`
          : `${employeeName} applied for leave`,
      body: withNote(`${summary(request)}. Pending approval.`, "Reason", request.reason),
      emailTemplate: "leaveSubmitted",
      emailVars: {
        heading: "New Leave Request Submitted",
        description: `${employeeName} has submitted a leave request for your approval.`,
        employeeName,
        requestDate: formatDay(request.createdAt ?? new Date()),
        leaveDate: formatRange(request.startDate, request.endDate),
        ...(request.reason?.trim() ? { reason: request.reason.trim() } : {}),
        ctaLabel: "Review request",
        footnote:
          "This is an automated notification to inform you of a pending employee leave request.",
      },
    });

    if (onBehalf) {
      const employee = await loadMemberRecipient(
        prisma,
        request.organizationId,
        request.membershipId,
      );
      if (employee) {
        await notifySafely({
          organizationId: request.organizationId,
          type: "leave.submitted_on_behalf",
          eventKey: `leave.submitted:${request.id}`,
          actorMembershipId: actor.membershipId,
          entityType: "leave_request",
          entityId: request.id,
          linkPath: myLeaveLink(request),
          recipients: [employee],
          content: () => ({
            title: `${actor.name || "HR"} applied for leave on your behalf`,
            body: `${summary(request)}. Pending approval.`,
          }),
        });
      }
    }
  });

/** Leave automatically approved upon submission: audience is informed and employee receives approval notice. */
export const notifyLeaveAutoApproved = (
  request: LeaveRequestNotice,
  actor: { membershipId: string | null; name: string | null },
) =>
  notifyAfter("leave.auto_approved", async () => {
    const employeeName = personName(request.membership?.user);
    const audience = await loadAudience(request);

    await notifyAudience(request, {
      type: "leave.auto_approved",
      eventKey: `leave.auto_approved:${request.id}`,
      actorMembershipId: actor.membershipId,
      recipients: audience.filter((recipient) => recipient.membershipId !== request.membershipId),
      title: (recipient) =>
        recipient.reason === "admin" || recipient.permissions.includes("leave.approve")
          ? `${employeeName} requested leave (Auto-approved)`
          : `${employeeName} applied for leave (Auto-approved)`,
      body: withNote(`${summary(request)}. Auto-approved.`, "Reason", request.reason),
      emailTemplate: "leaveRecorded",
      emailVars: {
        heading: "Leave auto-approved",
        description: `${employeeName}'s leave request was automatically approved. View the details below.`,
        leaveType: request.leaveType?.name ?? "Leave",
        ...(request.createdAt ? { requestDate: formatDay(request.createdAt) } : {}),
        leaveDate: formatRange(request.startDate, request.endDate),
        ...(request.reason?.trim() ? { reason: request.reason.trim() } : {}),
      },
      ctaLabel: "View leave",
      link: (recipient) => (audienceLink(recipient) ? "leave?tab=leave-tracker" : null),
    });

    const employee = await loadMemberRecipient(
      prisma,
      request.organizationId,
      request.membershipId,
    );
    if (employee) {
      await notifySafely({
        organizationId: request.organizationId,
        type: "leave.approved",
        eventKey: `leave.approved:${request.id}`,
        actorMembershipId: null,
        entityType: "leave_request",
        entityId: request.id,
        linkPath: myLeaveLink(request),
        recipients: [employee],
        emailTemplate: "leaveRecorded",
        emailVars: {
          heading: "Leave request approved",
          description:
            "Your leave request has been automatically approved. View the details below.",
          leaveType: request.leaveType?.name ?? "Leave",
          ...(request.createdAt ? { requestDate: formatDay(request.createdAt) } : {}),
          leaveDate: formatRange(request.startDate, request.endDate),
          ...(request.reason?.trim() ? { reason: request.reason.trim() } : {}),
        },
        content: () => ({
          title: "Your leave was auto-approved",
          body: withNote(`${summary(request)} was auto-approved.`, "Reason", request.reason),
          ctaLabel: "View leave",
        }),
      });
    }
  });

/** Leave HR recorded and approved in one step: the employee and their leave audience are told it is on record. */
export const notifyLeaveRecorded = (
  request: LeaveRequestNotice,
  actor: { membershipId: string | null; name: string | null },
) =>
  notifyAfter("leave.recorded", async () => {
    const employeeName = personName(request.membership?.user);
    const by = actor.name ? ` by ${actor.name}` : "";

    const employee = await loadMemberRecipient(
      prisma,
      request.organizationId,
      request.membershipId,
    );
    if (employee) {
      await notifySafely({
        organizationId: request.organizationId,
        type: "leave.recorded",
        eventKey: `leave.recorded:${request.id}`,
        actorMembershipId: actor.membershipId,
        entityType: "leave_request",
        entityId: request.id,
        linkPath: myLeaveLink(request),
        recipients: [employee],
        emailTemplate: "leaveRecorded",
        emailVars: {
          leaveType: request.leaveType?.name ?? "Leave",
          ...(request.createdAt ? { requestDate: formatDay(request.createdAt) } : {}),
          leaveDate: formatRange(request.startDate, request.endDate),
          ...(request.reason?.trim() ? { reason: request.reason.trim() } : {}),
        },
        content: () => ({
          title: "Leave recorded successfully",
          body: withNote(
            `${summary(request)} was recorded and approved${by}.`,
            "Reason",
            request.reason,
          ),
          ctaLabel: "View leave",
        }),
      });
    }

    const audience = await loadAudience(request);
    await notifyAudience(request, {
      type: "leave.recorded",
      eventKey: `leave.recorded:${request.id}`,
      actorMembershipId: actor.membershipId,
      recipients: audience.filter((recipient) => recipient.membershipId !== request.membershipId),
      title: () => `Leave recorded for ${employeeName}`,
      body: withNote(`${summary(request)}. Recorded and approved${by}.`, "Reason", request.reason),
      ctaLabel: "View leave",
      link: (recipient) => (audienceLink(recipient) ? "leave?tab=leave-tracker" : null),
    });
  });

type Decision = "approved" | "rejected";

export const notifyLeaveDecision = (
  request: LeaveRequestNotice,
  decision: Decision,
  actor: { membershipId: string | null; name: string | null },
  note?: string | null,
) =>
  notifyAfter(`leave.${decision}`, async () => {
    const employee = await loadMemberRecipient(
      prisma,
      request.organizationId,
      request.membershipId,
    );
    if (!employee) return;
    const by = actor.name ? ` by ${actor.name}` : "";
    await notifySafely({
      organizationId: request.organizationId,
      type: `leave.${decision}`,
      eventKey: `leave.${decision}:${request.id}`,
      actorMembershipId: actor.membershipId,
      entityType: "leave_request",
      entityId: request.id,
      linkPath: myLeaveLink(request),
      recipients: [employee],
      emailTemplate: decision === "approved" ? ("leaveRecorded" as const) : ("leaveRejected" as const),
      emailVars:
        decision === "approved"
          ? {
              heading: "Leave request approved",
              description: "Your leave request has been approved. View the details below.",
              leaveType: request.leaveType?.name ?? "Leave",
              ...(request.createdAt ? { requestDate: formatDay(request.createdAt) } : {}),
              leaveDate: formatRange(request.startDate, request.endDate),
              ...(request.reason?.trim() ? { reason: request.reason.trim() } : {}),
            }
          : {
              heading: "Leave request rejected",
              description:
                "Your leave request has been reviewed and rejected. Please check the details below.",
              leaveType: request.leaveType?.name ?? "Leave",
              ...(request.createdAt ? { requestDate: formatDay(request.createdAt) } : {}),
              leaveDate: formatRange(request.startDate, request.endDate),
              ...(note?.trim() ? { reasonForRejection: note.trim() } : {}),
            },
      content: () => ({
        title: `Your leave was ${decision}`,
        body: withNote(`${summary(request)} was ${decision}${by}.`, "Note", note),
        ctaLabel: "View leave",
      }),
    });
  });

export const notifyLeaveCancelled = (
  request: LeaveRequestNotice,
  previousStatus: string,
  actor: { membershipId: string | null; name: string | null },
  cancelReason?: string | null,
) =>
  notifyAfter("leave.cancelled", async () => {
    const employeeName = personName(request.membership?.user);
    const byEmployee = actor.membershipId === request.membershipId;
    const eventKey = `leave.cancelled:${request.id}`;

    if (byEmployee) {
      const audience = await loadAudience(request);
      await notifyAudience(request, {
        type: "leave.cancelled",
        eventKey,
        actorMembershipId: actor.membershipId,
        recipients: audience,
        title: () =>
          previousStatus === "approved"
            ? `${employeeName} cancelled approved leave`
            : `${employeeName} withdrew a leave request`,
        body: withNote(`${summary(request)}.`, "Reason", cancelReason),
        emailTemplate: "leaveWithdrawn",
        emailVars: {
          heading:
            previousStatus === "approved"
              ? "Approved leave withdrawn"
              : "Leave request withdrawn",
          description: `${employeeName} withdrew a leave request. View the details below.`,
          leaveType: request.leaveType?.name ?? "Leave",
          ...(request.createdAt ? { requestDate: formatDay(request.createdAt) } : {}),
          leaveDate: formatRange(request.startDate, request.endDate),
          ...(cancelReason?.trim() ? { withdrawalReason: cancelReason.trim() } : {}),
        },
        ctaLabel: "View leave",
        // Pending withdrawals only clear a queue item; approved cancellations change plans.
        email: (recipient) =>
          previousStatus === "approved" && recipient.reason !== "department_head",
      });
      return;
    }

    const employee = await loadMemberRecipient(
      prisma,
      request.organizationId,
      request.membershipId,
    );
    if (!employee) return;
    await notifySafely({
      organizationId: request.organizationId,
      type: "leave.cancelled",
      eventKey,
      actorMembershipId: actor.membershipId,
      entityType: "leave_request",
      entityId: request.id,
      linkPath: myLeaveLink(request),
      recipients: [employee],
      emailTemplate: "leaveWithdrawn",
      emailVars: {
        heading: "Leave request cancelled",
        description: `Your leave request was cancelled${actor.name ? ` by ${actor.name}` : ""}. View the details below.`,
        leaveType: request.leaveType?.name ?? "Leave",
        ...(request.createdAt ? { requestDate: formatDay(request.createdAt) } : {}),
        leaveDate: formatRange(request.startDate, request.endDate),
        ...(cancelReason?.trim() ? { withdrawalReason: cancelReason.trim() } : {}),
      },
      content: () => ({
        title: "Your leave was cancelled",
        body: withNote(
          `${summary(request)} was cancelled${actor.name ? ` by ${actor.name}` : ""}.`,
          "Reason",
          cancelReason,
        ),
        ctaLabel: "View leave",
      }),
    });
  });

export const notifyLeaveBalanceAdjusted = (args: {
  organizationId: string;
  membershipId: string;
  ledgerId: string;
  leaveTypeName: string;
  amount: string;
  note?: string | null;
  actor: { membershipId: string | null; name: string | null };
}) =>
  notifyAfter("leave.balance_adjusted", async () => {
    const employee = await loadMemberRecipient(prisma, args.organizationId, args.membershipId);
    if (!employee) return;
    const value = Number(args.amount);
    const change = `${value > 0 ? "+" : ""}${value} day${Math.abs(value) === 1 ? "" : "s"}`;
    await notifySafely({
      organizationId: args.organizationId,
      type: "leave.balance_adjusted",
      eventKey: `leave.balance_adjusted:${args.ledgerId}`,
      actorMembershipId: args.actor.membershipId,
      entityType: "leave_balance",
      entityId: args.ledgerId,
      linkPath: "time-leave?pane=requests",
      recipients: [employee],
      email: () => false,
      content: () => ({
        title: `Your ${args.leaveTypeName} balance changed`,
        body: withNote(
          `${change}${args.actor.name ? ` by ${args.actor.name}` : ""}.`,
          "Note",
          args.note,
        ),
      }),
    });
  });
