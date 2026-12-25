import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import {
  employmentScope,
  FIRST_DAY_SELECT,
  firstDayHere,
  fromEntityName,
  loadEarlierEmployment,
} from "../../lib/employment-history.js";
import { HttpError } from "../../lib/errors.js";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { taxDocumentObjectKey } from "../../lib/storage/document-keys.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { notifyForm16Requested } from "../notifications/events/form16.js";
import { personName } from "../notifications/events/format.js";
import { reindexRequestSource } from "../employees/request-index.js";
import {
  FORM16_DOCUMENT_TYPES,
  completedFinancialYears,
  employedDuringFinancialYear,
  financialYearLabel,
  form16DownloadName,
  form16Name,
  form16TypeLabel,
  type Form16DocumentType,
} from "./form16.rules.js";
import { issuedToPerson } from "./form16.service.js";

const router = Router();
const self = [
  requireAuth,
  requirePermission("form16.self.view"),
  requireModuleEnabled("payroll"),
] as const;

const requireMembership = (req: AuthedRequest, res: Response) => {
  if (req.membershipId) return true;
  res.status(403).json({ success: false, message: "No membership in this organization." });
  return false;
};

const loadSelf = async (req: AuthedRequest) => {
  const member = await prisma.membership.findFirst({
    where: { id: req.membershipId!, organizationId: req.organizationId! },
    select: {
      ...FIRST_DAY_SELECT,
      lastWorkingDay: true,
      employeeNumber: true,
      organization: { select: { name: true } },
    },
  });
  if (!member) throw new HttpError(404, "NOT_FOUND", "Membership not found.");
  return { ...member, joinedOn: firstDayHere(member) };
};

/** Completed years the employee worked in, plus any year Finance has published for. */
const yearsFor = (
  member: { joinedOn: Date | null; lastWorkingDay: Date | null },
  extra: string[],
) =>
  [
    ...new Set([
      ...completedFinancialYears(new Date()).filter((fy) =>
        employedDuringFinancialYear(member, fy),
      ),
      ...extra,
    ]),
  ].toSorted((a, b) => b.localeCompare(a));

router.get("/", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const organizationId = req.organizationId!;
  const membershipId = req.membershipId!;
  const earlier = await loadEarlierEmployment(prisma, organizationId, membershipId);
  const [member, docs, requests] = await Promise.all([
    loadSelf(req),
    prisma.taxDocument.findMany({
      where: {
        status: "published",
        ...employmentScope({ organizationId, membershipId }, earlier, issuedToPerson),
      },
      orderBy: [{ financialYear: "desc" }, { documentType: "asc" }],
    }),
    prisma.taxDocumentRequest.findMany({ where: { organizationId, membershipId } }),
  ]);
  const years = yearsFor(
    member,
    docs.map((doc) => doc.financialYear),
  );
  res.json({
    success: true,
    data: {
      entityName: member.organization.name,
      years: years.map((financialYear) => {
        const own = docs.filter((doc) => doc.financialYear === financialYear);
        const request = requests.find((row) => row.financialYear === financialYear);
        return {
          financialYear,
          label: financialYearLabel(financialYear),
          employedHere: employedDuringFinancialYear(member, financialYear),
          documents: own
            .toSorted(
              (a, b) =>
                FORM16_DOCUMENT_TYPES.indexOf(a.documentType as Form16DocumentType) -
                FORM16_DOCUMENT_TYPES.indexOf(b.documentType as Form16DocumentType),
            )
            .map((doc) => ({
              id: doc.id,
              documentType: doc.documentType,
              documentLabel: form16TypeLabel(doc.documentType, doc.financialYear),
              version: doc.version,
              revised: doc.version > 1,
              publishedAt: doc.publishedAt,
              fileSize: doc.fileSize,
              fromEntity: fromEntityName(earlier, doc.organizationId),
            })),
          request:
            request && !own.some((doc) => doc.organizationId === organizationId)
              ? { status: request.status, requestedAt: request.requestedAt }
              : null,
        };
      }),
    },
  });
});

router.get("/:id/file", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const organizationId = req.organizationId!;
  const membershipId = req.membershipId!;
  const earlier = await loadEarlierEmployment(prisma, organizationId, membershipId);
  const doc = await prisma.taxDocument.findFirst({
    where: {
      id: String(req.params.id ?? ""),
      status: "published",
      ...employmentScope({ organizationId, membershipId }, earlier, issuedToPerson),
    },
  });
  if (!doc) throw new HttpError(404, "NOT_FOUND", "Form 130 not found.");
  let body: Buffer;
  try {
    body = await getBlobStorage().getObject(
      taxDocumentObjectKey(doc.organizationId, doc.storageKey),
    );
  } catch {
    throw new HttpError(404, "form16_file_missing", "The file is not available right now.");
  }
  const member = await loadSelf(req);
  await writeAuditLog(prisma, {
    organizationId,
    actorUserId: req.user?.id ?? null,
    actorName: actorDisplayName(req.user),
    action: "EXPORT",
    module: "payroll",
    feature: "form16",
    entityType: "tax_document",
    entityId: doc.id,
    description: `Downloaded own ${form16TypeLabel(doc.documentType, doc.financialYear)} for ${financialYearLabel(doc.financialYear)}.`,
  });
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${form16DownloadName({
      documentType: doc.documentType as Form16DocumentType,
      financialYear: doc.financialYear,
      employeeNumber: member.employeeNumber,
      employeeName: personName(req.user),
      version: doc.version,
    })}"`,
  );
  res.setHeader("Cache-Control", "private, no-store");
  res.send(body);
});

const requestSchema = z.object({
  financialYear: z.string(),
  note: z.string().trim().max(500).optional(),
});

/** Asks Finance for a Form 130 that has not been published. Asking twice changes nothing. */
router.post("/requests", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const parsed = requestSchema.safeParse(req.body ?? {});
  if (!parsed.success) throw new HttpError(400, "form16_request_input", "Choose a financial year.");
  const organizationId = req.organizationId!;
  const membershipId = req.membershipId!;
  const { financialYear } = parsed.data;
  const member = await loadSelf(req);
  if (!yearsFor(member, []).includes(financialYear)) {
    throw new HttpError(
      400,
      "form16_bad_year",
      `You cannot request a ${form16Name(financialYear)} for ${financialYearLabel(financialYear)}.`,
    );
  }
  const published = await prisma.taxDocument.count({
    where: { organizationId, membershipId, financialYear, status: "published" },
  });
  if (published) {
    throw new HttpError(
      409,
      "form16_already_published",
      `Your ${form16Name(financialYear)} for ${financialYearLabel(financialYear)} is already available.`,
    );
  }
  const existing = await prisma.taxDocumentRequest.findUnique({
    where: { membershipId_financialYear: { membershipId, financialYear } },
  });
  if (existing?.status === "open") {
    res.json({
      success: true,
      data: { status: existing.status, requestedAt: existing.requestedAt, alreadyRequested: true },
    });
    return;
  }
  const now = new Date();
  const note = parsed.data.note || null;
  const request = existing
    ? await prisma.taxDocumentRequest.update({
        where: { id: existing.id },
        data: { status: "open", requestedAt: now, fulfilledAt: null, note },
      })
    : await prisma.taxDocumentRequest.create({
        data: { organizationId, membershipId, financialYear, note, requestedAt: now },
      });
  await writeAuditLog(prisma, {
    organizationId,
    actorUserId: req.user?.id ?? null,
    actorName: actorDisplayName(req.user),
    action: "SUBMIT",
    module: "payroll",
    feature: "form16",
    entityType: "tax_document_request",
    entityId: request.id,
    description: `Requested ${form16Name(financialYear)} for ${financialYearLabel(financialYear)}.`,
  });
  await notifyForm16Requested(organizationId, {
    requestId: request.id,
    requestedAt: request.requestedAt,
    membershipId,
    financialYear,
    note,
  });
  res.status(201).json({
    success: true,
    data: { status: request.status, requestedAt: request.requestedAt, alreadyRequested: false },
  });
});

/** Withdraws an employee's open Form 130 request. */
router.post("/requests/:id/withdraw", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const organizationId = req.organizationId!;
  const membershipId = req.membershipId!;
  const id = String(req.params.id ?? "");

  const existing = await prisma.taxDocumentRequest.findFirst({
    where: { id, organizationId, membershipId },
  });
  if (!existing) {
    throw new HttpError(404, "NOT_FOUND", "Form 130 request not found.");
  }
  if (existing.status !== "open") {
    throw new HttpError(
      409,
      "form16_request_not_open",
      `Only open ${form16Name(existing.financialYear)} requests can be withdrawn.`,
    );
  }

  const claimed = await prisma.taxDocumentRequest.updateMany({
    where: { id: existing.id, organizationId, membershipId, status: "open" },
    data: { status: "withdrawn" },
  });
  if (claimed.count === 0) {
    throw new HttpError(
      409,
      "form16_request_not_open",
      `Only open ${form16Name(existing.financialYear)} requests can be withdrawn.`,
    );
  }

  await writeAuditLog(prisma, {
    organizationId,
    actorUserId: req.user?.id ?? null,
    actorName: actorDisplayName(req.user),
    action: "UPDATE",
    module: "payroll",
    feature: "form16",
    entityType: "tax_document_request",
    entityId: existing.id,
    description: `Withdrew ${form16Name(existing.financialYear)} request for ${financialYearLabel(existing.financialYear)}.`,
  });

  void reindexRequestSource(organizationId, "form16", existing.id);

  res.json({
    success: true,
    message: `${form16Name(existing.financialYear)} request has been withdrawn.`,
    data: { id: existing.id, status: "withdrawn" },
  });
});

export default router;
