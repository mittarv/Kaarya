import { Router } from "express";
import { Prisma } from "../../lib/prisma.js";
import { snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { hasPermission } from "../../lib/permissions.js";
import { prisma } from "../../lib/prisma.js";
import { saveCompanyLogo } from "../../lib/uploads.js";
import {
  requireAuth,
  requireAnyPermission,
  requireOrgMember,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { ensureDefaultCompany } from "./company.provision.js";
import {
  COMPANY_MESSAGES,
  parentWouldCycle,
  validateCompanyUpdate,
  type ValidatedAddress,
} from "./company.validation.js";
import { companySnapshot, serializeCompany } from "./serialize-company.js";

const companyRouter = Router();
const companyRead = [requireAuth, requireAnyPermission("company.read", "company.manage")] as const;

const companyInclude = {
  addresses: true,
  parent: { select: { id: true, name: true } },
} as const;

const ADDRESS_TYPES = ["REGISTERED_OFFICE", "HEADQUARTERS", "CORPORATE"] as const;

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: "Company/entity not found." });
};

const loadCompany = (organizationId: string, companyId: string) =>
  prisma.company.findFirst({
    where: { id: companyId, organizationId },
    include: companyInclude,
  });

const actorName = (req: AuthedRequest) =>
  `${req.user?.firstName ?? ""} ${req.user?.lastName ?? ""}`.trim() || req.user?.email || null;

companyRouter.get("/", ...companyRead, async (req: AuthedRequest, res) => {
  const organization = await prisma.organization.findUnique({
    where: { id: req.organizationId },
  });
  if (organization) {
    await ensureDefaultCompany(prisma, {
      organizationId: organization.id,
      name: organization.legalName || organization.name,
      logoUrl: organization.logoUrl,
      createdByUserId: organization.createdByUserId,
      addressLine1: organization.addressLine1,
      addressLine2: organization.addressLine2,
      city: organization.city,
      country: organization.country,
      postalCode: organization.postalCode,
    });
  }

  const rows = await prisma.company.findMany({
    where: { organizationId: req.organizationId },
    include: companyInclude,
    orderBy: { createdAt: "asc" },
  });
  res.json({ success: true, data: rows.map((row) => serializeCompany(row)) });
});

companyRouter.get("/:companyId", ...companyRead, async (req: AuthedRequest, res) => {
  const company = await loadCompany(req.organizationId!, String(req.params.companyId));
  if (!company) {
    notFound(res);
    return;
  }
  res.json({ success: true, data: serializeCompany(company) });
});

companyRouter.put("/:companyId", requireAuth, requireOrgMember, async (req: AuthedRequest, res) => {
  if (!hasPermission(req.permissions, "company.manage")) {
    res.status(403).json({
      success: false,
      message: "You do not have permission to update company information.",
    });
    return;
  }

  const company = await loadCompany(req.organizationId!, String(req.params.companyId));
  if (!company) {
    notFound(res);
    return;
  }

  const parsed = validateCompanyUpdate(req.body ?? {});
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: COMPANY_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  if (parsed.values.parentCompanyId === company.id) {
    res.status(400).json({
      success: false,
      message: COMPANY_MESSAGES.fieldsInvalid,
      fields: { parentCompanyId: COMPANY_MESSAGES.parentSelf },
    });
    return;
  }

  if (parsed.values.parentCompanyId) {
    const siblings = await prisma.company.findMany({
      where: { organizationId: req.organizationId },
      select: { id: true, parentCompanyId: true },
    });
    const chain = new Map(siblings.map((row) => [row.id, row.parentCompanyId]));
    const parent = siblings.find((row) => row.id === parsed.values!.parentCompanyId);
    if (!parent) {
      res.status(400).json({
        success: false,
        message: COMPANY_MESSAGES.fieldsInvalid,
        fields: { parentCompanyId: COMPANY_MESSAGES.parentMissing },
      });
      return;
    }
    if (parentWouldCycle(company.id, parsed.values.parentCompanyId, chain)) {
      res.status(400).json({
        success: false,
        message: COMPANY_MESSAGES.fieldsInvalid,
        fields: { parentCompanyId: COMPANY_MESSAGES.parentCycle },
      });
      return;
    }
  }

  let logoUrl = company.logoUrl;
  if (parsed.values.removeLogo) {
    logoUrl = null;
  }
  if (parsed.values.logoDataUrl) {
    try {
      logoUrl = await saveCompanyLogo(req.organizationId!, company.id, parsed.values.logoDataUrl);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "";
      res.status(400).json({
        success: false,
        message:
          detail.includes("PNG") || detail.includes("1.5")
            ? detail
            : "Unable to upload the company logo. Please try again.",
      });
      return;
    }
  }

  const addresses: Record<(typeof ADDRESS_TYPES)[number], ValidatedAddress | null> = {
    REGISTERED_OFFICE: parsed.values.registeredOffice,
    HEADQUARTERS: parsed.values.headquarters,
    CORPORATE: parsed.values.corporate,
  };

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.company.update({
        where: { id: company.id },
        data: {
          name: parsed.values!.name,
          parentCompanyId: parsed.values!.parentCompanyId,
          logoUrl,
          updatedByUserId: req.user!.id,
        },
      });

      for (const addressType of ADDRESS_TYPES) {
        const next = addresses[addressType];
        const existing = company.addresses.find((row) => row.addressType === addressType);
        if (!next) {
          if (existing) {
            await tx.companyAddress.delete({ where: { id: existing.id } });
          }
          continue;
        }
        if (existing) {
          await tx.companyAddress.update({
            where: { id: existing.id },
            data: next,
          });
        } else {
          await tx.companyAddress.create({
            data: {
              companyId: company.id,
              addressType,
              ...next,
            },
          });
        }
      }

      const fresh = await tx.company.findFirstOrThrow({
        where: { id: company.id, organizationId: req.organizationId },
        include: companyInclude,
      });
      const before = companySnapshot(serializeCompany(company));
      const after = companySnapshot(serializeCompany(fresh));
      const diff = snapshotDiff(before, after);
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorName(req),
        action: "COMPANY_UPDATED",
        entityType: "company",
        entityId: company.id,
        ...diff,
      });
      return fresh;
    });

    res.json({
      success: true,
      message: "Company information saved.",
      data: serializeCompany(updated),
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({
        success: false,
        message: "A company with that name already exists in this organization.",
        fields: { name: "A company with that name already exists in this organization." },
      });
      return;
    }
    res.status(500).json({
      success: false,
      message: "Something went wrong while updating the company information. Please try again.",
    });
  }
});

export default companyRouter;
