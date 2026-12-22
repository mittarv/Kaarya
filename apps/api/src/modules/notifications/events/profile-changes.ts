import {
  loadMemberRecipient,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { withNote } from "./format.js";

export type ProfileChangeNotice = {
  id: string;
  organizationId: string;
  membershipId: string;
  section: string;
  employeeName: string;
  createdAt: Date;
};

type Actor = { membershipId: string | null; name: string | null };

/**
 * Notifies everyone who can approve this employee's profile changes (people.edit, within
 * their scope) that a change is waiting — not just the entity admins.
 */
export const notifyProfileChangeSubmitted = (change: ProfileChangeNotice, actor: Actor) =>
  notifyAfter("profile_change.submitted", async () => {
    const audience = await resolveSubjectAudience(prisma, {
      organizationId: change.organizationId,
      subjectMembershipId: change.membershipId,
      permissions: ["people.edit"],
      includeManager: false,
      includeDepartmentHead: false,
    });
    const reviewers = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    if (!reviewers.length) return;

    await notifySafely({
      organizationId: change.organizationId,
      type: "profile_change.submitted",
      eventKey: `profile_change.submitted:${change.id}:${change.createdAt.getTime()}`,
      actorMembershipId: actor.membershipId,
      entityType: "profile_change_request",
      entityId: change.id,
      linkPath: "approvals?pane=profile-changes",
      recipients: reviewers,
      emailTemplate: "profileChangeRequest",
      emailVars: {
        heading: "Profile Change Request",
        mobileHeading: "Profile Changes Pending",
        description: `${change.employeeName} has requested an update to their profile details. Please review and approve the changes.`,
        mobileDescription: `${change.employeeName} has requested a change to their profile details. Your approval is required.`,
        employeeName: change.employeeName,
        ctaLabel: "Review request",
        footnote: "This notification has been sent to you for review and necessary action.",
      },
      content: () => ({
        title: "Profile change pending",
        body: `${change.employeeName} submitted a ${change.section} update for approval.`,
        ctaLabel: "Review change",
      }),
    });
  });

/** Tells the employee their profile change was approved or rejected. */
export const notifyProfileChangeDecided = (
  change: ProfileChangeNotice,
  actor: Actor,
  decision: "approved" | "rejected",
  reason: string | null,
) =>
  notifyAfter(`profile_change.${decision}`, async () => {
    const employee = await loadMemberRecipient(prisma, change.organizationId, change.membershipId);
    if (!employee) return;

    await notifySafely({
      organizationId: change.organizationId,
      type: `profile_change.${decision}`,
      eventKey: `profile_change.${decision}:${change.id}`,
      actorMembershipId: actor.membershipId,
      entityType: "profile_change_request",
      entityId: change.id,
      linkPath: "my-requests",
      recipients: [employee],
      content: () => ({
        title: `Profile change ${decision}`,
        body: withNote(`Your ${change.section} update was ${decision}.`, "Reason", reason),
        ctaLabel: "View my requests",
      }),
    });
  });
