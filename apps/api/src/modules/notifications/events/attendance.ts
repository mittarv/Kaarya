import { randomUUID } from "node:crypto";
import {
  loadMemberRecipient,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { dayCountLabel, formatDay, personName, withNote } from "./format.js";

type RegularizationNotice = {
  id: string;
  organizationId: string;
  membershipId: string;
  status: string;
  reason?: string | null;
  record?: { workDate: Date } | null;
  membership?: {
    user: { firstName: string; lastName: string; email: string } | null;
  } | null;
};

const workDay = (reg: RegularizationNotice) =>
  reg.record?.workDate ? formatDay(reg.record.workDate) : "a past day";

export const notifyRegularizationSubmitted = (reg: RegularizationNotice) =>
  notifyAfter("regularization.submitted", async () => {
    const audience = await resolveSubjectAudience(prisma, {
      organizationId: reg.organizationId,
      subjectMembershipId: reg.membershipId,
      permissions: ["attendance.approve"],
    });
    const canReview = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    const fyi = audience.filter((recipient) => !canReview.includes(recipient));
    const employeeName = personName(reg.membership?.user);
    const base = {
      organizationId: reg.organizationId,
      type: "regularization.submitted",
      eventKey: `regularization.submitted:${reg.id}`,
      actorMembershipId: reg.membershipId,
      entityType: "attendance_regularization",
      entityId: reg.id,
    };
    const body = withNote(`Attendance correction for ${workDay(reg)}.`, "Reason", reg.reason);
    const mail = {
      emailTemplate: "requestPending" as const,
      emailVars: {
        badge: "ATTENDANCE",
        heading: "Attendance Regularisation Request",
        employeeName,
        workDate: workDay(reg),
      },
    };
    await notifySafely({
      ...base,
      linkPath: "leave?tab=approvals",
      recipients: canReview,
      emailTemplate: mail.emailTemplate,
      emailVars: {
        ...mail.emailVars,
        description: `${employeeName} has asked to correct their attendance. Please review the request.`,
        footnote: "This notification has been sent to you for review and necessary action.",
      },
      content: () => ({
        title: `${employeeName} asked to correct attendance`,
        body,
        ctaLabel: "Review request",
      }),
    });
    await notifySafely({
      ...base,
      linkPath: null,
      recipients: fyi,
      emailTemplate: mail.emailTemplate,
      emailVars: {
        ...mail.emailVars,
        description: `${employeeName} has asked to correct their attendance. This is for your information.`,
        ctaUrl: "",
      },
      content: () => ({ title: `${employeeName} asked to correct attendance`, body }),
    });
  });

const clockIn = (value: Date, timeZone: string) => {
  try {
    return value.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
  } catch {
    return value.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
};

/** A missed check-out saves without approval, so the reporting manager and the admins (or, failing both, attendance approvers) get a heads-up to review it. */
export const notifyMissedCheckoutSubmitted = (args: {
  organizationId: string;
  membershipId: string;
  attendanceRecordId: string;
  workDate: string;
  checkOut: Date;
  timeZone: string;
  reason: string | null;
  actorName: string;
}) =>
  notifyAfter("attendance.missed_checkout", async () => {
    const audience = await resolveSubjectAudience(prisma, {
      organizationId: args.organizationId,
      subjectMembershipId: args.membershipId,
      permissions: ["attendance.approve"],
      includeDepartmentHead: false,
    });
    const informed = audience.filter(
      (recipient) => recipient.reason === "manager" || recipient.reason === "admin",
    );
    const recipients = informed.length
      ? informed
      : audience.filter((recipient) => recipient.permissions.length > 0);
    if (!recipients.length) return;
    await notifySafely({
      organizationId: args.organizationId,
      type: "attendance.missed_checkout",
      eventKey: `attendance.missed_checkout:${args.attendanceRecordId}`,
      actorMembershipId: args.membershipId,
      entityType: "attendance_record",
      entityId: args.attendanceRecordId,
      // FYI only: a manager may not have access to the team attendance page.
      linkPath: null,
      recipients,
      emailTemplate: "attendanceNotice",
      emailVars: {
        badge: "ATTENDANCE",
        heading: "Missed Check-out Entered",
        description: `${args.actorName} entered a check-out time they had missed. It is already saved, so you only need to act if it looks wrong.`,
        employeeName: args.actorName,
        workDate: formatDay(args.workDate),
        checkOutTime: clockIn(args.checkOut, args.timeZone),
        ctaUrl: "",
      },
      content: () => ({
        title: `${args.actorName} entered a missed check-out`,
        body: withNote(
          `Check-out for ${formatDay(args.workDate)} entered as ${clockIn(args.checkOut, args.timeZone)}.`,
          "Reason",
          args.reason,
        ),
      }),
    });
  });

export const notifyRegularizationDecision = (
  reg: RegularizationNotice,
  actor: { membershipId: string | null; name: string | null },
  note?: string | null,
) =>
  notifyAfter(`regularization.${reg.status}`, async () => {
    if (reg.status !== "approved" && reg.status !== "rejected") return;
    const employee = await loadMemberRecipient(prisma, reg.organizationId, reg.membershipId);
    if (!employee) return;
    await notifySafely({
      organizationId: reg.organizationId,
      type: `regularization.${reg.status}`,
      eventKey: `regularization.${reg.status}:${reg.id}`,
      actorMembershipId: actor.membershipId,
      entityType: "attendance_regularization",
      entityId: reg.id,
      linkPath: "time-leave?pane=attendance",
      recipients: [employee],
      emailTemplate: reg.status === "approved" ? "requestApproved" : "requestRejected",
      emailVars: {
        badge: "ATTENDANCE",
        heading: `Attendance Correction ${reg.status === "approved" ? "Approved" : "Rejected"}`,
        description: `Your attendance correction for ${workDay(reg)} was ${reg.status}.`,
        workDate: workDay(reg),
        ...(reg.status === "approved"
          ? { approvedBy: actor.name ?? "" }
          : { rejectedBy: actor.name ?? "", reasonForRejection: note?.trim() ?? "" }),
      },
      content: () => ({
        title: `Your attendance correction was ${reg.status}`,
        body: withNote(
          `The request for ${workDay(reg)} was ${reg.status}${actor.name ? ` by ${actor.name}` : ""}.`,
          "Note",
          note,
        ),
        ctaLabel: "View attendance",
      }),
    });
  });

export const notifyCompOffCredited = (args: {
  organizationId: string;
  membershipId: string;
  creditId: string;
  amount: string;
  leaveTypeName: string;
  sourceWorkDate: string;
  actor: { membershipId: string | null; name: string | null };
}) =>
  notifyAfter("comp_off.credited", async () => {
    const employee = await loadMemberRecipient(prisma, args.organizationId, args.membershipId);
    if (!employee) return;
    await notifySafely({
      organizationId: args.organizationId,
      type: "comp_off.credited",
      eventKey: `comp_off.credited:${args.creditId}`,
      actorMembershipId: args.actor.membershipId,
      entityType: "comp_off_credit",
      entityId: args.creditId,
      linkPath: "time-leave?pane=requests",
      recipients: [employee],
      content: () => ({
        title: `You earned ${dayCountLabel(args.amount)} of comp-off`,
        body: `${args.leaveTypeName} credited for working on ${formatDay(args.sourceWorkDate)}.`,
        ctaLabel: "View balance",
      }),
    });
  });

/** One in-app note per affected employee, listing their corrected days. */
export const notifyAttendanceCorrected = (args: {
  organizationId: string;
  recordIds: string[];
  reason: string;
  actor: { membershipId: string | null; name: string | null };
}) =>
  notifyAfter("attendance.corrected", async () => {
    if (!args.recordIds.length) return;
    const records = await prisma.attendanceRecord.findMany({
      where: { organizationId: args.organizationId, id: { in: args.recordIds } },
      select: { id: true, membershipId: true, workDate: true },
      orderBy: { workDate: "asc" },
    });
    const batchId = randomUUID();
    const byMember = new Map<string, typeof records>();
    for (const record of records) {
      byMember.set(record.membershipId, [...(byMember.get(record.membershipId) ?? []), record]);
    }
    for (const [membershipId, rows] of byMember) {
      const employee = await loadMemberRecipient(prisma, args.organizationId, membershipId);
      if (!employee) continue;
      const days = rows.map((row) => formatDay(row.workDate));
      const shown =
        days.length > 3
          ? `${days.slice(0, 3).join(", ")} and ${days.length - 3} more`
          : days.join(", ");
      await notifySafely({
        organizationId: args.organizationId,
        type: "attendance.corrected",
        eventKey: `attendance.corrected:${batchId}`,
        actorMembershipId: args.actor.membershipId,
        entityType: "attendance_record",
        entityId: rows[0]!.id,
        linkPath: "time-leave?pane=attendance",
        recipients: [employee],
        email: () => false,
        content: () => ({
          title: "Your attendance was updated",
          body: withNote(`${args.actor.name || "HR"} corrected ${shown}.`, "Reason", args.reason),
        }),
      });
    }
  });
