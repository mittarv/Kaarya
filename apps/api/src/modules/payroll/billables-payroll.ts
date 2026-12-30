import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../lib/prisma.js";
import { activeEmploymentFilter } from "../../lib/employee-offboard.js";
import { HttpError } from "../../lib/http.js";
import { decimalToNumber } from "./payroll.helpers.js";
import { periodLabel } from "./payroll-run.rules.js";

const payable = "approved for payment";
const unpaid = new Set(["", "pending", "unpaid", "not paid", "approved for payment"]);
const normalize = (text: string) => text.trim().toLowerCase().replace(/[_-]+/g, " ");

const payoutDetails = z.object({
  title: z.string(),
  description: z.string().nullable(),
  amount: z
    .number()
    .min(0.01)
    .lt(10 ** 16),
  currency: z.string().regex(/^[a-z]{3}$/i),
  status: z.string(),
  payoutStatus: z.string().nullable(),
});

export function readBillablesPayout(details: unknown) {
  const result = payoutDetails.safeParse(details);
  if (!result.success) return null;
  const claim = result.data;
  if (normalize(claim.status) !== payable || !unpaid.has(normalize(claim.payoutStatus ?? ""))) {
    return null;
  }
  return claim;
}

/** Payslip row name. PayslipItem.label holds 160 characters, so the longest titles are cut to fit. */
export function billablesPayslipLabel(title: string) {
  const text = [...title.trim()];
  const room = 160 - "Reimbursement ()".length;
  const cut = text.slice(0, room - 1).join("");
  const shown = text.length > room ? `${cut.trimEnd()}…` : text.join("");
  return shown ? `Reimbursement (${shown})` : "Reimbursement";
}

type Payout = {
  id: string;
  billablesPayoutKey: string;
  membershipId: string;
  status: string;
  payrollRecordId: string | null;
  title: string;
  description: string;
  currency: string;
  expenseDate: Date;
  amountApproved: number;
  category: { name: string; taxable: boolean };
};

export async function loadBillablesPayouts(
  tx: Prisma.TransactionClient,
  entityId: string,
  targets: { id: string; user: { email: string } }[],
  draftIds: string[],
  periodEnd: string,
): Promise<{ payouts: Payout[]; ambiguousMemberIds: Set<string> }> {
  const ambiguousMemberIds = new Set<string>();
  if (!targets.length) return { payouts: [], ambiguousMemberIds };
  const select = { organizationId: true, providerOrgId: true };
  let connection = await tx.billablesConnection.findUnique({
    where: { organizationId: entityId, legacyEntityId: entityId },
    select,
  });
  if (!connection) {
    const instance = await tx.instance.findUnique({
      where: { singleton: 1 },
      select: { id: true },
    });
    if (!instance) return { payouts: [], ambiguousMemberIds };
    connection = await tx.billablesConnection.findUnique({
      where: { organizationId: instance.id, legacyEntityId: null },
      select,
    });
  }
  if (!connection) return { payouts: [], ambiguousMemberIds };

  const members = new Map(targets.map(({ id, user }) => [user.email.trim().toLowerCase(), id]));
  const rows = await tx.billablesClaim.findMany({
    where: {
      organizationId: connection.organizationId,
      employeeEmail: { in: [...members.keys()] },
      expenseDate: { lte: periodEnd },
      details: { path: "$.status", equals: "Approved for Payment" },
    },
    orderBy: [{ expenseDate: "asc" }, { externalId: "asc" }],
  });
  const candidates = rows.flatMap((row) => {
    const details = readBillablesPayout(row.details);
    const membershipId = row.employeeEmail ? members.get(row.employeeEmail) : undefined;
    if (!details || !row.employeeEmail || !membershipId) return [];
    return [
      {
        ...details,
        membershipId,
        email: row.employeeEmail,
        expenseDate: new Date(row.expenseDate),
        key: connection.providerOrgId + ":" + row.externalId,
      },
    ];
  });
  if (!candidates.length) return { payouts: [], ambiguousMemberIds };

  const [existing, otherMembers, category] = await Promise.all([
    tx.reimbursementClaim.findMany({
      where: { billablesPayoutKey: { in: candidates.map(({ key }) => key) } },
      select: {
        billablesPayoutKey: true,
        id: true,
        entityId: true,
        membershipId: true,
        status: true,
        payrollRecordId: true,
        category: { select: { name: true, taxable: true } },
      },
    }),
    tx.membership.findMany({
      where: {
        organizationId: { not: entityId },
        isEmployed: true,
        ...activeEmploymentFilter(),
        user: { email: { in: candidates.map(({ email }) => email) } },
        organization: {
          status: "ACTIVE",
          reimbursementSettings: { source: "billables" },
          modules: { some: { moduleId: "reimbursements", enabled: true } },
        },
      },
      select: { user: { select: { email: true } } },
    }),
    tx.reimbursementCategory.findUnique({
      where: { entityId_nameKey: { entityId, nameKey: "billables:payroll" } },
      select: { name: true, taxable: true },
    }),
  ]);
  const byKey = new Map(existing.map((claim) => [claim.billablesPayoutKey, claim]));
  const ambiguous = new Set(otherMembers.map(({ user }) => user.email.trim().toLowerCase()));
  const drafts = new Set(draftIds);
  const payouts = candidates.flatMap((claim) => {
    const prior = byKey.get(claim.key);
    if (
      prior &&
      (prior.entityId !== entityId ||
        !["ready_for_payout", "queued_for_payroll"].includes(prior.status) ||
        (prior.payrollRecordId &&
          (prior.membershipId !== claim.membershipId || !drafts.has(prior.payrollRecordId))))
    )
      return [];
    if (ambiguous.has(claim.email)) {
      ambiguousMemberIds.add(claim.membershipId);
      return [];
    }
    return [
      {
        id: prior?.id ?? randomUUID(),
        billablesPayoutKey: claim.key,
        membershipId: claim.membershipId,
        status: prior?.status ?? "ready_for_payout",
        payrollRecordId: prior?.payrollRecordId ?? null,
        title: claim.title.slice(0, 160),
        description: (claim.description ?? "").slice(0, 1000),
        currency: claim.currency.toUpperCase(),
        expenseDate: claim.expenseDate,
        amountApproved: claim.amount,
        category: prior?.category ?? category ?? { name: "Billables Reimbursement", taxable: true },
      },
    ];
  });
  return { payouts, ambiguousMemberIds };
}

/**
 * What published payslips paid this employee for Billables claims, by payout key. Scoped to the
 * membership because a sync can move a claim to someone else after it was paid.
 */
export async function loadBillablesPayments(
  db: Prisma.TransactionClient,
  entityId: string,
  membershipId: string,
  keys: string[],
) {
  const claims = await db.reimbursementClaim.findMany({
    where: { entityId, membershipId, billablesPayoutKey: { in: keys }, status: "paid" },
    select: { billablesPayoutKey: true, amountApproved: true, payrollRecordId: true },
  });
  const payslips = await db.payslip.findMany({
    where: {
      entityId,
      membershipId,
      status: "published",
      id: { in: claims.flatMap((claim) => claim.payrollRecordId ?? []) },
    },
    select: {
      id: true,
      currency: true,
      run: { select: { periodYear: true, periodMonth: true } },
    },
  });
  const paidOn = new Map(payslips.map((payslip) => [payslip.id, payslip]));
  return new Map(
    claims.flatMap((claim) => {
      const payslip = paidOn.get(claim.payrollRecordId ?? "");
      if (!payslip || !claim.billablesPayoutKey) return [];
      const amount = decimalToNumber(claim.amountApproved) ?? 0;
      const period = periodLabel(payslip.run.periodYear, payslip.run.periodMonth);
      return [[claim.billablesPayoutKey, { amount, currency: payslip.currency, period }] as const];
    }),
  );
}

export async function saveBillablesPayout(
  tx: Prisma.TransactionClient,
  entityId: string,
  payout: Payout,
) {
  const values = {
    membershipId: payout.membershipId,
    title: payout.title,
    description: payout.description,
    expenseDate: payout.expenseDate,
    amountApproved: payout.amountApproved,
    amountClaimed: payout.amountApproved,
    currency: payout.currency,
  };
  const updated = await tx.reimbursementClaim.updateMany({
    where: {
      id: payout.id,
      entityId,
      billablesPayoutKey: payout.billablesPayoutKey,
      status: payout.status,
      payrollRecordId: payout.payrollRecordId,
    },
    data: values,
  });
  if (updated.count) return;
  const category = await tx.reimbursementCategory.upsert({
    where: { entityId_nameKey: { entityId, nameKey: "billables:payroll" } },
    update: {},
    create: {
      entityId,
      nameKey: "billables:payroll",
      name: "Billables Reimbursement",
      receiptRequired: false,
    },
    select: { id: true },
  });
  try {
    await tx.reimbursementClaim.create({
      data: {
        ...values,
        id: payout.id,
        entityId,
        categoryId: category.id,
        billablesPayoutKey: payout.billablesPayoutKey,
        status: "ready_for_payout",
      },
    });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      throw new HttpError(
        409,
        "This Billables reimbursement was picked up by another payroll. Recalculate to refresh it.",
      );
    }
    throw error;
  }
}
