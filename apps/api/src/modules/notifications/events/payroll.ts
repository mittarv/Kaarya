import { loadMemberRecipient } from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";

type Actor = { membershipId: string | null; name: string | null };

/** Tells each employee their payslip for the month is ready to view and download. */
export const notifyPayslipsPublished = (
  run: { id: string; entityId: string; label: string },
  payslips: Array<{ id: string; membershipId: string }>,
  actor: Actor,
) =>
  notifyAfter("payroll.payslip_published", async () => {
    for (const payslip of payslips) {
      const employee = await loadMemberRecipient(prisma, run.entityId, payslip.membershipId);
      if (!employee) continue;
      await notifySafely({
        organizationId: run.entityId,
        type: "payroll.payslip_published",
        eventKey: `payroll.payslip_published:${payslip.id}`,
        actorMembershipId: actor.membershipId,
        entityType: "payslip",
        entityId: payslip.id,
        linkPath: `payslips?payslip=${payslip.id}`,
        recipients: [employee],
        content: () => ({
          title: `Your payslip for ${run.label} is ready`,
          body: "You can view the breakdown and download it as a PDF.",
          ctaLabel: "View payslip",
        }),
      });
    }
  });
