import {
  loadMemberRecipient,
  resolvePermissionHolders,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { financialYearLabel, form16Name } from "../../payroll/form16.rules.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { escapeHtml } from "../mailer.js";
import { formatDay, personName } from "./format.js";

type Actor = { membershipId: string | null; name: string | null };

/**
 * One notice per employee and year, however many parts were published together. The
 * email links to the HRMS; the PDF is never attached.
 */
export const notifyForm16Published = (
  organizationId: string,
  documents: Array<{ id: string; membershipId: string; financialYear: string; revised: boolean }>,
  _actor: Actor,
) =>
  notifyAfter("payroll.form16_published", async () => {
    const groups = new Map<string, typeof documents>();
    for (const doc of documents) {
      const key = `${doc.membershipId}:${doc.financialYear}`;
      groups.set(key, [...(groups.get(key) ?? []), doc]);
    }
    for (const group of groups.values()) {
      const [first] = group;
      const employee = await loadMemberRecipient(prisma, organizationId, first.membershipId);
      if (!employee) continue;
      const fy = financialYearLabel(first.financialYear);
      const form = form16Name(first.financialYear);
      const revised = group.some((doc) => doc.revised);
      await notifySafely({
        organizationId,
        type: revised ? "payroll.form16_reissued" : "payroll.form16_published",
        eventKey: `payroll.form16_published:${group.map((doc) => doc.id).join(",")}`,
        actorMembershipId: null,
        entityType: "tax_document",
        entityId: first.id,
        linkPath: `payslips?tab=form16&fy=${first.financialYear}`,
        recipients: [employee],
        email: () => true,
        emailTemplate: "requestApproved",
        emailVars: {
          badge: "TAX DOCUMENT",
          heading: revised ? `Revised ${form} Available` : `${form} Now Available`,
          description: revised
            ? `Your employer issued a corrected ${form}. Please download the latest version from Kaarya.`
            : `Your ${form} for ${fy} is ready. You can view and download it from My Payslips.`,
          formName: form,
          financialYear: fy,
        },
        content: () =>
          revised
            ? {
                title: `A revised ${form} for ${fy} is available`,
                body: `Your employer issued a corrected ${form}. Download the latest version from Kaarya.`,
                ctaLabel: `View ${form}`,
              }
            : {
                title: `Your ${form} for ${fy} is now available`,
                body: "You can view and download it from My Payslips.",
                ctaLabel: `View ${form}`,
              },
      });
    }
  });

/** In-app summary for whoever ran a bulk publish. */
export const notifyForm16PublishSummary = (
  organizationId: string,
  input: {
    actorMembershipId: string;
    financialYear: string;
    publishedCount: number;
    failedCount: number;
    eventId: string;
  },
) =>
  notifyAfter("payroll.form16_publish_summary", async () => {
    const recipient = await loadMemberRecipient(
      prisma,
      organizationId,
      input.actorMembershipId,
      "admin",
    );
    if (!recipient) return;
    const fy = financialYearLabel(input.financialYear);
    await notifySafely({
      organizationId,
      type: "payroll.form16_publish_summary",
      eventKey: `payroll.form16_publish_summary:${input.eventId}`,
      actorMembershipId: null,
      entityType: "tax_document_batch",
      entityId: input.eventId,
      linkPath: `form16?fy=${input.financialYear}`,
      recipients: [recipient],
      email: () => false,
      content: () => ({
        title: `Published ${input.publishedCount} ${form16Name(input.financialYear)} document${input.publishedCount === 1 ? "" : "s"} for ${fy}`,
        body: input.failedCount
          ? `${input.failedCount} could not be published. Open Form 130 to review them.`
          : "Employees have been notified.",
      }),
    });
  });

export const notifyForm16Requested = (
  organizationId: string,
  input: {
    requestId: string;
    requestedAt: Date;
    membershipId: string;
    financialYear: string;
    note: string | null;
  },
) =>
  notifyAfter("payroll.form16_requested", async () => {
    const [recipients, member] = await Promise.all([
      resolvePermissionHolders(prisma, {
        organizationId,
        permissions: ["form16.manage"],
        excludeMembershipIds: [input.membershipId],
      }),
      prisma.membership.findFirst({
        where: { id: input.membershipId, organizationId },
        select: { user: { select: { firstName: true, lastName: true, email: true } } },
      }),
    ]);
    if (!recipients.length) return;
    const who = personName(member?.user);
    const fy = financialYearLabel(input.financialYear);
    const form = form16Name(input.financialYear);
    await notifySafely({
      organizationId,
      type: "payroll.form16_requested",
      eventKey: `payroll.form16_requested:${input.requestId}:${input.requestedAt.getTime()}`,
      actorMembershipId: input.membershipId,
      entityType: "tax_document_request",
      entityId: input.requestId,
      linkPath: `form16?fy=${input.financialYear}&status=requested`,
      recipients,
      emailTemplate: "requestPending",
      emailVars: {
        badge: "TAX DOCUMENT",
        heading: `${form} Request`,
        description: `${who} has requested their ${form} for ${fy}. Please upload and publish it.`,
        employeeName: who,
        formName: form,
        financialYear: fy,
        requestedOn: formatDay(input.requestedAt),
        footnote: "This notification has been sent to you for review and necessary action.",
      },
      content: () => {
        const cleanNote = input.note?.trim();
        return {
          title: `${who} requested their ${form} for ${fy}`,
          body: cleanNote
            ? escapeHtml(cleanNote)
            : "Upload and publish it from Finance → Form 130.",
          ctaLabel: "Open Form 130",
        };
      },
    });
  });
