import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../../lib/employee-offboard.js";
import { isMoveEnd } from "../../../lib/employment-history.js";
import { logger } from "../../../lib/logger.js";
import {
  loadMemberRecipient,
  resolvePermissionHolders,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { formatPayrollMoneyExact } from "../../payroll/money-display.js";
import {
  employeeLineChanges,
  storedLineChanges,
  type PayslipLineChange,
} from "../../payroll/payslip-calc.js";
import { renderPayslipPdf } from "../../payroll/payslip-pdf.js";
import { loadPayslipDetail, payslipFileName } from "../../payroll/payslip-read.js";
import { getMailer, sendMail } from "../mailer.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { withNote } from "./format.js";

type Actor = { membershipId: string | null; name: string | null };

/** The entity someone moved on to, where they now read the payslips of the one they left. */
const movedMembership = (membershipId: string) =>
  prisma.membership.findFirst({
    where: {
      user: { memberships: { some: { id: membershipId } } },
      movesIn: { some: {} },
      employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
    },
    select: { id: true, organizationId: true },
  });

/** What payroll paid for each reimbursement it changed, and why. */
const reimbursementNote = (changes: PayslipLineChange[], currency: string) =>
  employeeLineChanges(changes)
    .map((change) => {
      const title = change.label.replace(/^Reimbursement \((.*)\)$/, "$1");
      const paid = formatPayrollMoneyExact(change.amount!, currency);
      const claimed = formatPayrollMoneyExact(change.calculated, currency);
      return withNote(`${title}: ${paid} paid of ${claimed} claimed.`, "Reason", change.reason);
    })
    .join("\n");

/** Tells each employee their payslip for the month is ready to view and download. */
export const notifyPayslipsPublished = (
  run: { id: string; entityId: string; label: string },
  payslips: Array<{ id: string; membershipId: string }>,
  actor: Actor,
) =>
  notifyAfter("payroll.payslip_published", async () => {
    const rows = await prisma.payslip.findMany({
      where: { entityId: run.entityId, id: { in: payslips.map((payslip) => payslip.id) } },
      select: { id: true, currency: true, lineChanges: true },
    });
    const notes = new Map(
      rows.map((row) => [
        row.id,
        reimbursementNote(storedLineChanges(row.lineChanges), row.currency),
      ]),
    );
    const ready = "You can view the breakdown and download it as a PDF.";
    for (const payslip of payslips) {
      let organizationId = run.entityId;
      let employee = await loadMemberRecipient(prisma, organizationId, payslip.membershipId);
      const moved = employee ? null : await movedMembership(payslip.membershipId);
      if (moved) {
        organizationId = moved.organizationId;
        employee = await loadMemberRecipient(prisma, organizationId, moved.id);
      }
      if (!employee) continue;
      await notifySafely({
        organizationId,
        type: "payroll.payslip_published",
        eventKey: `payroll.payslip_published:${payslip.id}`,
        actorMembershipId: moved ? null : actor.membershipId,
        entityType: "payslip",
        entityId: payslip.id,
        linkPath: `payslips?payslip=${payslip.id}`,
        recipients: [employee],
        content: () => ({
          title: `Your payslip for ${run.label} is ready`,
          body: notes.get(payslip.id) || ready,
          // Changed reimbursements are told in Kaarya only.
          emailBody: ready,
          ctaLabel: "View payslip",
        }),
      });
    }
  });

/** Once per run, tells people who can edit payroll who reaches a work anniversary that month. */
export const notifyPayrollAnniversaries = (
  run: { id: string; entityId: string; label: string },
  count: number,
  actor: Actor,
) =>
  notifyAfter("payroll.anniversaries", async () => {
    if (count === 0) return;
    const recipients = await resolvePermissionHolders(prisma, {
      organizationId: run.entityId,
      permissions: ["payroll.edit"],
    });
    if (!recipients.length) return;
    await notifySafely({
      organizationId: run.entityId,
      type: "payroll.anniversaries",
      eventKey: `payroll.anniversaries:${run.id}`,
      actorMembershipId: actor.membershipId,
      entityType: "payroll_run",
      entityId: run.id,
      linkPath: `payroll?run=${run.id}`,
      recipients,
      email: () => false,
      content: () => ({
        title: `${count} ${count === 1 ? "person reaches" : "people reach"} a work anniversary in ${run.label}`,
        body: "See who on the payroll run. Pay does not change on its own.",
        ctaLabel: "Open payroll",
      }),
    });
  });

/**
 * Leavers cannot sign in once they have exited, so their last payslip is emailed
 * as a PDF instead, preferring the personal address they gave over the work one.
 */
export const emailFinalPayslips = (
  run: { entityId: string; label: string; periodEnd: Date },
  payslips: Array<{ id: string; membershipId: string }>,
) =>
  notifyAfter("payroll.final_payslip", async () => {
    if (payslips.length === 0 || !(await getMailer())) return;
    const leavers = await prisma.membership.findMany({
      where: {
        organizationId: run.entityId,
        id: { in: payslips.map((row) => row.membershipId) },
        OR: [
          { employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS },
          { lastWorkingDay: { not: null, lte: run.periodEnd } },
        ],
      },
      select: {
        id: true,
        lastWorkingDay: true,
        user: { select: { email: true, firstName: true } },
        profile: { select: { personalEmail: true } },
        organization: { select: { name: true } },
      },
    });
    // Someone who moved to another entity still signs in and reads it there.
    const moves = await prisma.employeeMove.findMany({
      where: { fromMembershipId: { in: leavers.map((member) => member.id) } },
      select: { fromMembershipId: true, effectiveOn: true },
    });
    for (const member of leavers) {
      const lastDay = member.lastWorkingDay?.toISOString().slice(0, 10) ?? null;
      if (isMoveEnd(moves, member.id, lastDay)) continue;
      const payslip = payslips.find((row) => row.membershipId === member.id)!;
      const to = member.profile?.personalEmail?.trim() || member.user.email;
      try {
        const slip = await loadPayslipDetail(
          { id: payslip.id, status: "published" },
          { organizationId: run.entityId, self: true, reveal: false },
        );
        if (!slip) continue;
        await sendMail(
          to,
          "finalPayslip",
          {
            firstName: member.user.firstName || "there",
            periodLabel: run.label,
            orgName: member.organization.name,
          },
          {
            organizationId: run.entityId,
            attachments: [
              {
                filename: payslipFileName(slip),
                content: await renderPayslipPdf(slip),
                contentType: "application/pdf",
              },
            ],
          },
        );
      } catch (error) {
        logger.warn(
          { err: error, payslipId: payslip.id, membershipId: member.id },
          "Failed to email final payslip",
        );
      }
    }
  });
