import type { Response } from "express";
import { loadFieldPolicies, seesSensitiveValuesPlain } from "../../lib/field-sensitivity.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { amountInWords } from "./amount-in-words.js";
import { renderPayslipPdf } from "./payslip-pdf.js";
import {
  payslipCompany,
  payslipFrozen,
  payslipIdentity,
  serializePayslipDetail,
  type PayslipDetail,
} from "./serialize-payslip.js";

const detailInclude = {
  run: { select: { periodYear: true, periodMonth: true, periodStart: true, periodEnd: true } },
  items: true,
  adjustments: { orderBy: { createdAt: "asc" as const } },
  membership: {
    select: {
      profile: {
        select: {
          taxIdentifier: true,
          uan: true,
          pfNumber: true,
          esicNumber: true,
          bankName: true,
          bankAccountNumber: true,
          bankCode: true,
        },
      },
    },
  },
  entity: {
    select: {
      name: true,
      legalName: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      postalCode: true,
      country: true,
      taxId: true,
    },
  },
} satisfies Prisma.PayslipInclude;

/**
 * Loads and serializes multiple payslips with their lines, employer header,
 * tax and bank ids in a single batched query.
 */
export const loadPayslipDetails = async (
  where: Prisma.PayslipWhereInput,
  viewer: {
    organizationId: string;
    self: boolean;
    reveal: boolean;
    membershipRole?: string | null;
    platformEntityAccess?: boolean;
  },
  options?: {
    skip?: number;
    take?: number;
    orderBy?: Prisma.PayslipOrderByWithRelationInput[];
  },
): Promise<PayslipDetail[]> => {
  const result = await prisma.payslip.findMany({
    where: { ...where, entityId: viewer.organizationId },
    include: detailInclude,
    skip: options?.skip,
    take: options?.take,
    orderBy: options?.orderBy ?? [
      { run: { periodYear: "desc" } },
      { run: { periodMonth: "desc" } },
      { membership: { employeeNumber: "asc" } },
    ],
  });
  const rows = result ?? [];
  if (rows.length === 0) return [];
  const plain = seesSensitiveValuesPlain({
    membershipRole: viewer.membershipRole,
    platformEntityAccess: viewer.platformEntityAccess,
  });
  const reveal = viewer.self || viewer.reveal || plain;
  const policies = reveal ? [] : await loadFieldPolicies(viewer.organizationId);

  return rows.map((row) => {
    const frozen = payslipFrozen(row.employee);
    const detail = serializePayslipDetail(row, {
      identity: payslipIdentity(frozen?.identity ?? row.membership.profile, {
        policies,
        reveal,
      }),
      company: frozen?.company ?? payslipCompany(row.entity),
    });
    return { ...detail, netPayInWords: amountInWords(detail.netPay, detail.currency) };
  });
};

/**
 * One payslip with its lines, the employer header and the employee's tax and bank
 * ids. `self` means the employee is reading their own payslip.
 */
export const loadPayslipDetail = async (
  where: Prisma.PayslipWhereInput,
  viewer: {
    organizationId: string;
    self: boolean;
    reveal: boolean;
    membershipRole?: string | null;
    platformEntityAccess?: boolean;
  },
) => {
  const row = await prisma.payslip.findFirst({
    where: { ...where, entityId: viewer.organizationId },
    include: detailInclude,
  });
  if (!row) return null;
  const plain = seesSensitiveValuesPlain({
    membershipRole: viewer.membershipRole,
    platformEntityAccess: viewer.platformEntityAccess,
  });
  const reveal = viewer.self || viewer.reveal || plain;
  const policies = reveal ? [] : await loadFieldPolicies(viewer.organizationId);
  const frozen = payslipFrozen(row.employee);
  const detail = serializePayslipDetail(row, {
    identity: payslipIdentity(frozen?.identity ?? row.membership.profile, {
      policies,
      reveal,
    }),
    company: frozen?.company ?? payslipCompany(row.entity),
  });
  return { ...detail, netPayInWords: amountInWords(detail.netPay, detail.currency) };
};

const fileSafe = (value: string) => value.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/_+/g, "_");

export const payslipFileName = (slip: PayslipDetail) =>
  fileSafe(
    `Payslip_${slip.period.year}-${String(slip.period.month).padStart(2, "0")}_${slip.employee.employeeNumber || slip.employee.name}.pdf`,
  );

export const sendPayslipPdf = async (res: Response, slip: PayslipDetail) => {
  const pdf = await renderPayslipPdf(slip);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${payslipFileName(slip)}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
};
