import { decimalToString, toDateOnly } from "./payroll.helpers.js";

export const serializeReimbursementCategory = (row: {
  id: string;
  name: string;
  nameKey: string;
  policyLimit: { toString(): string } | null;
  limitType: string;
  excessPolicy: string;
  receiptRequired: boolean;
  taxable: boolean;
  status: string;
  sortOrder: number;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  id: row.id,
  name: row.name,
  nameKey: row.nameKey,
  policyLimit: decimalToString(row.policyLimit),
  limitType: row.limitType,
  excessPolicy: row.excessPolicy,
  receiptRequired: row.receiptRequired,
  taxable: row.taxable,
  status: row.status,
  sortOrder: row.sortOrder,
  description: row.description,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

export type ClaimActor = { name: string; role: string | null };

export const serializeClaimEvent = (
  row: {
    id: string;
    actorUserId: string | null;
    action: string;
    fromStatus: string | null;
    toStatus: string | null;
    amountClaimed: { toString(): string } | null;
    amountApproved: { toString(): string } | null;
    comment: string | null;
    createdAt: Date;
  },
  actor?: ClaimActor | null,
) => ({
  id: row.id,
  actorUserId: row.actorUserId,
  actorName: actor?.name ?? null,
  actorRole: actor?.role ?? null,
  action: row.action,
  fromStatus: row.fromStatus,
  toStatus: row.toStatus,
  amountClaimed: decimalToString(row.amountClaimed),
  amountApproved: decimalToString(row.amountApproved),
  comment: row.comment,
  createdAt: row.createdAt.toISOString(),
});

type ClaimMembership = {
  id: string;
  employeeNumber: string | null;
  user: { firstName: string; lastName: string; email: string };
  department?: { name: string } | null;
};

type ClaimCategory = {
  id: string;
  name: string;
  taxable: boolean;
  receiptRequired: boolean;
  limitType: string;
  excessPolicy: string;
  policyLimit: { toString(): string } | null;
};

export const serializeReimbursementClaim = (
  row: {
    id: string;
    membershipId: string;
    categoryId: string;
    status: string;
    title?: string;
    expenseDate: Date;
    description: string;
    currency: string;
    amountClaimed: { toString(): string };
    amountApproved: { toString(): string } | null;
    exceededLimit: boolean;
    receiptStorageKey: string | null;
    receiptFileName: string | null;
    receiptMimeType: string | null;
    receiptFileSize: number | null;
    attachments?: Array<{
      id: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
    }>;
    reviewerComment: string | null;
    resubmittedFromId: string | null;
    payrollCycleId: string | null;
    payrollRecordId: string | null;
    paidAt: Date | null;
    submittedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    membership?: ClaimMembership;
    category?: ClaimCategory;
    events?: Array<Parameters<typeof serializeClaimEvent>[0]>;
  },
  opts?: {
    duplicateWarn?: boolean;
    actors?: Map<string, ClaimActor>;
    cycleNames?: Map<string, string>;
  },
) => ({
  id: row.id,
  membershipId: row.membershipId,
  categoryId: row.categoryId,
  status: row.status,
  title: row.title ?? "",
  expenseDate: toDateOnly(row.expenseDate),
  description: row.description,
  currency: row.currency,
  amountClaimed: decimalToString(row.amountClaimed)!,
  amountApproved: decimalToString(row.amountApproved),
  exceededLimit: row.exceededLimit,
  hasReceipt: Boolean(row.receiptStorageKey) || Boolean(row.attachments?.length),
  receiptFileName: row.receiptFileName,
  receiptMimeType: row.receiptMimeType,
  receiptFileSize: row.receiptFileSize,
  // Prefer the attachments table. Including both legacy columns and rows caused
  // the same receipt to render twice after remove/re-attach cycles.
  attachments: row.attachments?.length
    ? row.attachments.map((attachment) => ({
        id: attachment.id,
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        fileSize: attachment.fileSize,
      }))
    : row.receiptStorageKey && row.receiptFileName
      ? [
          {
            id: "legacy",
            fileName: row.receiptFileName,
            mimeType: row.receiptMimeType || "application/octet-stream",
            fileSize: row.receiptFileSize ?? 0,
          },
        ]
      : [],
  reviewerComment: row.reviewerComment,
  resubmittedFromId: row.resubmittedFromId,
  payrollCycleId: row.payrollCycleId,
  payrollCycleName: row.payrollCycleId ? (opts?.cycleNames?.get(row.payrollCycleId) ?? null) : null,
  payrollRecordId: row.payrollRecordId,
  paidAt: row.paidAt?.toISOString() ?? null,
  submittedAt: row.submittedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  duplicateWarn: opts?.duplicateWarn ?? false,
  membership: row.membership
    ? {
        id: row.membership.id,
        employeeNumber: row.membership.employeeNumber,
        name: [row.membership.user.firstName, row.membership.user.lastName]
          .filter(Boolean)
          .join(" "),
        email: row.membership.user.email,
        department: row.membership.department?.name ?? null,
      }
    : undefined,
  category: row.category
    ? {
        id: row.category.id,
        name: row.category.name,
        taxable: row.category.taxable,
        receiptRequired: row.category.receiptRequired,
        limitType: row.category.limitType,
        excessPolicy: row.category.excessPolicy,
        policyLimit: decimalToString(row.category.policyLimit),
      }
    : undefined,
  events: row.events?.map((event) =>
    serializeClaimEvent(event, event.actorUserId ? opts?.actors?.get(event.actorUserId) : null),
  ),
});
