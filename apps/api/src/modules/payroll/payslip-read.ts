import type { Response } from "express";
import { loadFieldPolicies, seesSensitiveValuesPlain } from "../../lib/field-sensitivity.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { amountInWords } from "./amount-in-words.js";
import { roundPayrollAmount } from "./money-display.js";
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
  adjustments: {
    orderBy: { createdAt: "asc" as const },
    include: { recurring: { select: { totalMonths: true } } },
  },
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
      logoUrl: true,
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

type DetailRow = Prisma.PayslipGetPayload<{ include: typeof detailInclude }>;
type Viewer = {
  organizationId: string;
  self: boolean;
  reveal: boolean;
  membershipRole?: string | null;
  platformEntityAccess?: boolean;
};

const serializeDetails = async (rows: DetailRow[], viewer: Viewer) => {
  if (!rows.length) return [];
  const reveal =
    viewer.self ||
    viewer.reveal ||
    seesSensitiveValuesPlain({
      membershipRole: viewer.membershipRole,
      platformEntityAccess: viewer.platformEntityAccess,
    });
  const publisherIds = [
    ...new Set(
      rows.flatMap((row) =>
        row.status === "published" && row.publishedByUserId ? [row.publishedByUserId] : [],
      ),
    ),
  ];
  const [policies, publishers] = await Promise.all([
    reveal ? [] : loadFieldPolicies(viewer.organizationId),
    publisherIds.length
      ? prisma.user.findMany({
          where: { id: { in: publisherIds } },
          select: {
            id: true,
            firstName: true,
            lastName: true,
            memberships: {
              where: { organizationId: viewer.organizationId },
              select: { designation: { select: { name: true } } },
            },
          },
        })
      : [],
  ]);
  const publisherById = new Map(publishers.map((user) => [user.id, user]));

  return rows.map((row) => {
    const frozen = payslipFrozen(row.employee);
    const publisher =
      row.status === "published" ? publisherById.get(row.publishedByUserId ?? "") : undefined;
    const publisherName = publisher
      ? [publisher.firstName, publisher.lastName]
          .map((name) => name.trim())
          .filter(Boolean)
          .join(" ")
      : "";
    const detail = serializePayslipDetail(row, {
      identity: payslipIdentity(frozen?.identity ?? row.membership.profile, { policies, reveal }),
      company: { ...payslipCompany(row.entity), ...frozen?.company },
      authorizedBy: publisherName
        ? { name: publisherName, designation: publisher?.memberships[0]?.designation?.name ?? null }
        : null,
    });
    return {
      ...detail,
      netPayInWords: amountInWords(roundPayrollAmount(detail.netPay), detail.currency),
    };
  });
};

/**
 * Loads and serializes multiple payslips with their lines, employer header,
 * tax and bank ids in a single batched query.
 */
export const loadPayslipDetails = async (
  where: Prisma.PayslipWhereInput,
  viewer: Viewer,
  options?: {
    skip?: number;
    take?: number;
    orderBy?: Prisma.PayslipOrderByWithRelationInput[];
  },
) => {
  const rows = await prisma.payslip.findMany({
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
  return serializeDetails(rows ?? [], viewer);
};

/**
 * One payslip with its lines, the employer header and the employee's tax and bank
 * ids. `self` means the employee is reading their own payslip.
 */
export const loadPayslipDetail = async (where: Prisma.PayslipWhereInput, viewer: Viewer) => {
  const row = await prisma.payslip.findFirst({
    where: { ...where, entityId: viewer.organizationId },
    include: detailInclude,
  });
  if (!row) return null;
  const [detail] = await serializeDetails([row], viewer);
  return detail ?? null;
};

const fileSafe = (value: string) => value.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "_");

export const payslipFileName = (slip: PayslipDetail) =>
  fileSafe(
    `${fileSafe(slip.documentTitle).replace(/^_+|_+$/g, "") || "Payroll"}_${slip.period.year}-${String(slip.period.month).padStart(2, "0")}_${slip.employee.employeeNumber || slip.employee.name}.pdf`,
  );

export const sendPayslipPdf = async (res: Response, slip: PayslipDetail) => {
  const pdf = await renderPayslipPdf(slip);
  const fileName = payslipFileName(slip);
  const asciiName = fileName.normalize("NFKD").replace(/[^\x20-\x7e]+/g, "_");
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.send(pdf);
};
