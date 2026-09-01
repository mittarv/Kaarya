import { Router } from "express";
import { Prisma } from "../../lib/prisma.js";
import { snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { saveCompanyLogoBuffer } from "../../lib/uploads.js";
import { parseLogoUpload, type LogoUploadRequest } from "../../middleware/parse-logo-upload.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import {
  COMPANY_MESSAGES,
  validateCompanyUpdate,
  type AddressPatch,
  type ValidatedAddress,
} from "./company.validation.js";
import { companySnapshot, serializeCompany } from "./serialize-company.js";

const companyRouter = Router();
const companyRead = [requireAuth, requireAnyPermission("company.read", "company.manage")] as const;
const companyWrite = [requireAuth, requirePermission("company.manage")] as const;

const companyInclude = {
  addresses: true,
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

const addressValue = (patch: AddressPatch): ValidatedAddress | null | undefined =>
  patch.omitted ? undefined : patch.address;

companyRouter.get("/", ...companyRead, async (req: AuthedRequest, res) => {
  const rows = await prisma.company.findMany({
    where: { organizationId: req.organizationId, status: "ACTIVE" },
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

companyRouter.put("/:companyId", ...companyWrite, async (req: AuthedRequest, res) => {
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

  const addresses: Partial<Record<(typeof ADDRESS_TYPES)[number], ValidatedAddress | null>> = {};
  const registered = addressValue(parsed.values.registeredOffice);
  const headquarters = addressValue(parsed.values.headquarters);
  const corporate = addressValue(parsed.values.corporate);
  if (registered !== undefined) {
    addresses.REGISTERED_OFFICE = registered;
  }
  if (headquarters !== undefined) {
    addresses.HEADQUARTERS = headquarters;
  }
  if (corporate !== undefined) {
    addresses.CORPORATE = corporate;
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      await tx.company.update({
        where: { id: company.id },
        data: {
          name: parsed.values!.name,
          ...(parsed.values!.parentCompanyName.omitted
            ? {}
            : { parentCompanyName: parsed.values!.parentCompanyName.value }),
          ...(parsed.values!.removeLogo ? { logoUrl: null } : {}),
          updatedByUserId: req.user!.id,
        },
      });

      for (const addressType of ADDRESS_TYPES) {
        if (!Object.hasOwn(addresses, addressType)) {
          continue;
        }
        const next = addresses[addressType] ?? null;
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

    const primaryCompany = await prisma.company.findFirst({
      where: { organizationId: req.organizationId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    if (primaryCompany?.id === company.id) {
      const brandUpdate: { name?: string; logoUrl?: string | null } = {};
      if (parsed.values.name?.trim()) {
        brandUpdate.name = parsed.values.name.trim();
      }
      if (parsed.values.removeLogo) {
        brandUpdate.logoUrl = null;
      }
      if (Object.keys(brandUpdate).length) {
        await prisma.organization.update({
          where: { id: req.organizationId },
          data: brandUpdate,
        });
      }
    }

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

companyRouter.post(
  "/:companyId/logo",
  ...companyWrite,
  parseLogoUpload,
  async (req: AuthedRequest & LogoUploadRequest, res) => {
    const company = await loadCompany(req.organizationId!, String(req.params.companyId));
    if (!company) {
      notFound(res);
      return;
    }
    const upload = req.logoUpload;
    if (!upload) {
      res.status(400).json({ success: false, message: "Choose a logo image." });
      return;
    }
    try {
      const logoUrl = await saveCompanyLogoBuffer(
        req.organizationId!,
        company.id,
        upload.buffer,
        upload.mime,
      );
      const result = await prisma.company.update({
        where: { id: company.id },
        data: { logoUrl },
        include: companyInclude,
      });

      const primaryCompany = await prisma.company.findFirst({
        where: { organizationId: req.organizationId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      });
      if (primaryCompany?.id === company.id) {
        await prisma.organization.update({
          where: { id: req.organizationId },
          data: { logoUrl },
        });
      }

      res.json({
        success: true,
        message: "Logo saved.",
        data: serializeCompany(result),
      });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Could not save logo.",
      });
    }
  },
);

export default companyRouter;
