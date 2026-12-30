import { resolvePermissionHolders } from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { formatDay } from "./format.js";

/** Tells everyone in the new entity who can move people that someone arrived. */
export const notifyEmployeeMoved = (move: {
  moveId: string;
  /** The new entity. */
  organizationId: string;
  membershipId: string;
  userId: string;
  employeeName: string;
  fromEntityName: string;
  effectiveOn: string;
  movedBy: string | null;
  needsBiometricMapping: boolean;
  repeatingLeftBehind: number;
}) =>
  notifyAfter("employee.moved", async () => {
    const recipients = await resolvePermissionHolders(prisma, {
      organizationId: move.organizationId,
      permissions: ["people.move"],
      excludeMembershipIds: [move.membershipId],
    });
    if (!recipients.length) return;
    await notifySafely({
      organizationId: move.organizationId,
      type: "employee.moved",
      eventKey: `employee.moved:${move.moveId}`,
      entityType: "membership",
      entityId: move.membershipId,
      linkPath: `people/${move.userId}`,
      recipients,
      content: () => ({
        title: `${move.employeeName} moved from ${move.fromEntityName}`,
        body: [
          `First day here: ${formatDay(move.effectiveOn)}.`,
          move.movedBy ? `Moved by ${move.movedBy}.` : null,
          "Assign their salary before the next payroll.",
          move.needsBiometricMapping
            ? "Their biometric ID is used by someone else here, so map them again."
            : null,
          move.repeatingLeftBehind
            ? "Their repeating payroll items were not carried because the currency differs, so add them again."
            : null,
        ]
          .filter(Boolean)
          .join(" "),
        ctaLabel: "View employee",
      }),
    });
  });

/** Tells everyone who can move people that a scheduled move did not go through on its day. */
export const notifyScheduledMoveStopped = (move: {
  scheduledMoveId: string;
  /** The old entity, where the move was scheduled. */
  organizationId: string;
  membershipId: string;
  userId: string;
  employeeName: string;
  toEntityName: string;
  effectiveOn: string;
  reason: string;
}) =>
  notifyAfter("employee.move_stopped", async () => {
    const recipients = await resolvePermissionHolders(prisma, {
      organizationId: move.organizationId,
      permissions: ["people.move"],
      excludeMembershipIds: [move.membershipId],
    });
    if (!recipients.length) return;
    await notifySafely({
      organizationId: move.organizationId,
      type: "employee.move_stopped",
      // Once per move: a new reason while it waits is shown in the list of moves.
      eventKey: `employee.move_stopped:${move.scheduledMoveId}`,
      entityType: "membership",
      entityId: move.membershipId,
      linkPath: `people/${move.userId}`,
      recipients,
      content: () => ({
        title: `${move.employeeName} has not moved to ${move.toEntityName} yet`,
        body: `The move was planned for ${formatDay(move.effectiveOn)}. ${move.reason} It goes through by itself once this is fixed.`,
        ctaLabel: "View employee",
      }),
    });
  });
