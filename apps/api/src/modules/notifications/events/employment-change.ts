import {
  loadMemberRecipient,
  resolvePermissionHolders,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { formatDay } from "./format.js";

/** Tells the employee, and whoever assigns salaries, because the salary does not change with it. */
export const notifyTypeChanged = (change: {
  changeId: string;
  organizationId: string;
  membershipId: string;
  userId: string;
  employeeName: string;
  from: string | null;
  to: string;
  effectiveOn: string;
}) =>
  notifyAfter("employee.type_changed", async () => {
    const [employee, payroll] = await Promise.all([
      loadMemberRecipient(prisma, change.organizationId, change.membershipId),
      resolvePermissionHolders(prisma, {
        organizationId: change.organizationId,
        permissions: ["compensation.assign"],
        excludeMembershipIds: [change.membershipId],
      }),
    ]);
    const about = {
      organizationId: change.organizationId,
      type: "employee.type_changed",
      entityType: "membership",
      entityId: change.membershipId,
    };
    if (employee) {
      await notifySafely({
        ...about,
        eventKey: `employee.type_changed:${change.changeId}`,
        linkPath: "profile",
        recipients: [employee],
        content: () => ({
          title: `You are now ${change.to}`,
          body: `Your employee type changed from ${formatDay(change.effectiveOn)}. Your shift and leave days follow it.`,
          ctaLabel: "View profile",
        }),
      });
    }
    if (payroll.length) {
      await notifySafely({
        ...about,
        eventKey: `employee.type_changed:${change.changeId}:salary`,
        linkPath: `people/${change.userId}`,
        recipients: payroll,
        content: () => ({
          title: `${change.employeeName} is now ${change.to}`,
          body: `Their employee type changed from ${formatDay(change.effectiveOn)}${change.from ? `. It was ${change.from}` : ""}. Their salary did not change. Update it if it should.`,
          ctaLabel: "View employee",
        }),
      });
    }
  });

/** Tells everyone who can change types that a scheduled change did not go through on its day. */
export const notifyTypeChangeStopped = (change: {
  changeId: string;
  organizationId: string;
  membershipId: string;
  userId: string;
  employeeName: string;
  to: string;
  effectiveOn: string;
  reason: string;
}) =>
  notifyAfter("employee.type_change_stopped", async () => {
    const recipients = await resolvePermissionHolders(prisma, {
      organizationId: change.organizationId,
      permissions: ["people.change_type"],
      excludeMembershipIds: [change.membershipId],
    });
    if (!recipients.length) return;
    await notifySafely({
      organizationId: change.organizationId,
      type: "employee.type_change_stopped",
      // Once per change: a new reason while it waits is shown on the profile.
      eventKey: `employee.type_change_stopped:${change.changeId}`,
      entityType: "membership",
      entityId: change.membershipId,
      linkPath: `people/${change.userId}`,
      recipients,
      content: () => ({
        title: `${change.employeeName} has not become ${change.to} yet`,
        body: `The change was planned for ${formatDay(change.effectiveOn)}. ${change.reason} It goes through by itself once this is fixed.`,
        ctaLabel: "View employee",
      }),
    });
  });
