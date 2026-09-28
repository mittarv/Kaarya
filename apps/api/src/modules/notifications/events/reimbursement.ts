import {
  loadMemberRecipient,
  resolvePermissionHolders,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import type { Permission } from "../../../lib/permissions.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { formatDay, personName, withNote } from "./format.js";

type Money = { toString(): string } | number | null | undefined;

export type ClaimNotice = {
  id: string;
  entityId: string;
  membershipId: string;
  status: string;
  currency: string;
  amountClaimed: Money;
  amountApproved?: Money;
  expenseDate: Date;
  category?: { name: string } | null;
  membership?: {
    user: { firstName: string; lastName: string; email: string } | null;
  } | null;
};

type Actor = { membershipId: string | null; name: string | null };

const amount = (currency: string, value: Money) => {
  const number = Number(value?.toString() ?? 0);
  try {
    return new Intl.NumberFormat("en-IN", { style: "currency", currency }).format(number);
  } catch {
    return `${currency} ${number.toFixed(2)}`;
  }
};

const summary = (claim: ClaimNotice) =>
  `${claim.category?.name ?? "Expense"} · ${amount(claim.currency, claim.amountClaimed)} · ${formatDay(claim.expenseDate)}`;

const OPS_LINK = "reimbursement";
const MY_LINK = "my-reimbursement";

export const notifyClaimSubmitted = (claim: ClaimNotice, actor: Actor) =>
  notifyAfter("reimbursement.submitted", async () => {
    const audience = await resolveSubjectAudience(prisma, {
      organizationId: claim.entityId,
      subjectMembershipId: claim.membershipId,
      permissions: ["reimbursement.claims.review"],
      includeDepartmentHead: false,
    });
    const reviewers = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    const employeeName = personName(claim.membership?.user);
    await notifySafely({
      organizationId: claim.entityId,
      type: "reimbursement.submitted",
      eventKey: `reimbursement.submitted:${claim.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "reimbursement_claim",
      entityId: claim.id,
      linkPath: OPS_LINK,
      recipients: reviewers,
      content: () => ({
        title: `${employeeName} submitted an expense claim`,
        body: `${summary(claim)}. Awaiting review.`,
        ctaLabel: "Review claim",
      }),
    });
  });

export const notifyClaimWithdrawn = (claim: ClaimNotice, actor: Actor) =>
  notifyAfter("reimbursement.withdrawn", async () => {
    const audience = await resolveSubjectAudience(prisma, {
      organizationId: claim.entityId,
      subjectMembershipId: claim.membershipId,
      permissions: ["reimbursement.claims.review"],
      includeDepartmentHead: false,
    });
    const reviewers = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    await notifySafely({
      organizationId: claim.entityId,
      type: "reimbursement.withdrawn",
      eventKey: `reimbursement.withdrawn:${claim.id}:${Date.now()}`,
      actorMembershipId: actor.membershipId,
      entityType: "reimbursement_claim",
      entityId: claim.id,
      linkPath: OPS_LINK,
      recipients: reviewers,
      email: () => false,
      content: () => ({
        title: `${personName(claim.membership?.user)} withdrew an expense claim`,
        body: `${summary(claim)}.`,
      }),
    });
  });

const NEXT_QUEUE: Partial<Record<string, { permission: Permission; title: string }>> = {
  approved: {
    permission: "reimbursement.claims.finance_approve",
    title: "Expense claim needs finance approval",
  },
  partially_approved: {
    permission: "reimbursement.claims.finance_approve",
    title: "Expense claim needs finance approval",
  },
  ready_for_payout: {
    permission: "reimbursement.disbursement.manage",
    title: "Expense claim is ready for payout",
  },
};

const notifyNextQueue = async (claim: ClaimNotice, actor: Actor) => {
  const next = NEXT_QUEUE[claim.status];
  if (!next) return;
  const holders = await resolvePermissionHolders(prisma, {
    organizationId: claim.entityId,
    permissions: [next.permission],
    excludeMembershipIds: [claim.membershipId],
  });
  await notifySafely({
    organizationId: claim.entityId,
    type: `reimbursement.${claim.status}`,
    eventKey: `reimbursement.queue.${claim.status}:${claim.id}:${Date.now()}`,
    actorMembershipId: actor.membershipId,
    entityType: "reimbursement_claim",
    entityId: claim.id,
    linkPath: OPS_LINK,
    recipients: holders,
    content: () => ({
      title: next.title,
      body: `${personName(claim.membership?.user)} · ${claim.category?.name ?? "Expense"} · ${amount(claim.currency, claim.amountApproved ?? claim.amountClaimed)} approved.`,
      ctaLabel: "Open reimbursements",
    }),
  });
};

const EMPLOYEE_MESSAGES: Partial<Record<string, (claim: ClaimNotice) => string>> = {
  rejected: () => "Your expense claim was rejected",
  approved: () => "Your expense claim was approved",
  partially_approved: (claim) =>
    `Your expense claim was partly approved (${amount(claim.currency, claim.amountApproved)})`,
  ready_for_payout: () => "Your expense claim is approved for payout",
  paid: () => "Your expense claim was paid",
  payment_failed: () => "Payment for your expense claim failed",
};

/** Tells the employee where their claim stands and hands it to whoever acts next. */
export const notifyClaimProgress = (
  claim: ClaimNotice,
  actor: Actor,
  options: { comment?: string | null; emailEmployee?: boolean } = {},
) =>
  notifyAfter(`reimbursement.${claim.status}`, async () => {
    const message = EMPLOYEE_MESSAGES[claim.status];
    const eventStamp = Date.now();
    if (message) {
      const employee = await loadMemberRecipient(prisma, claim.entityId, claim.membershipId);
      if (employee) {
        await notifySafely({
          organizationId: claim.entityId,
          type: `reimbursement.${claim.status}`,
          eventKey: `reimbursement.${claim.status}:${claim.id}:${eventStamp}`,
          actorMembershipId: actor.membershipId,
          entityType: "reimbursement_claim",
          entityId: claim.id,
          linkPath: MY_LINK,
          recipients: [employee],
          email: () => options.emailEmployee !== false,
          content: () => ({
            title: message(claim),
            body: withNote(
              `${summary(claim)}${actor.name ? ` · updated by ${actor.name}` : ""}.`,
              "Comment",
              options.comment,
            ),
            ctaLabel: "View my claims",
          }),
        });
      }
    }
    await notifyNextQueue(claim, actor);
  });
