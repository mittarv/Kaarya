import type { Prisma } from "../../lib/prisma.js";
import { countryByCode } from "../../lib/countries.js";

type Db = Pick<Prisma.TransactionClient, "company" | "companyAddress">;

const mappedCountry = (value: string | null | undefined) => {
  const trimmed = value?.trim() || "";
  if (!trimmed) {
    return null;
  }
  if (trimmed.length === 2 && countryByCode(trimmed)) {
    return trimmed.toUpperCase();
  }
  const lower = trimmed.toLowerCase();
  if (lower === "india") return "IN";
  if (["united states", "usa", "us"].includes(lower)) return "US";
  if (["united kingdom", "uk", "great britain"].includes(lower)) return "GB";
  if (["united arab emirates", "uae"].includes(lower)) return "AE";
  if (lower === "singapore") return "SG";
  return countryByCode(trimmed) ? trimmed.toUpperCase() : null;
};

export const ensureDefaultCompany = async (
  db: Db,
  input: {
    organizationId: string;
    name: string;
    logoUrl?: string | null;
    createdByUserId?: string | null;
    addressLine1?: string | null;
    addressLine2?: string | null;
    city?: string | null;
    country?: string | null;
    postalCode?: string | null;
  },
) => {
  const existing = await db.company.findFirst({
    where: { organizationId: input.organizationId },
    orderBy: { createdAt: "asc" },
  });
  if (existing) {
    return existing;
  }

  const name = input.name.trim() || "Company";
  const company = await db.company.create({
    data: {
      organizationId: input.organizationId,
      name,
      logoUrl: input.logoUrl || null,
      createdByUserId: input.createdByUserId || null,
      updatedByUserId: input.createdByUserId || null,
    },
  });

  const line = [input.addressLine1, input.addressLine2].filter(Boolean).join("\n").trim();
  const country =
    mappedCountry(input.country) || (line || input.city || input.postalCode ? "IN" : null);
  if (country && (line || input.city || input.postalCode)) {
    await db.companyAddress.create({
      data: {
        companyId: company.id,
        addressType: "REGISTERED_OFFICE",
        addressLine: line || input.city || "Address not recorded",
        country,
        city: input.city?.trim() || null,
        postalCode: input.postalCode?.trim() || null,
      },
    });
  }

  return company;
};

export const syncPrimaryCompanyFromOrg = async (
  db: Db,
  org: {
    id: string;
    name: string;
    legalName?: string | null;
    logoUrl?: string | null;
    addressLine1?: string | null;
    addressLine2?: string | null;
    city?: string | null;
    country?: string | null;
    postalCode?: string | null;
  },
  userId?: string | null,
) => {
  const company = await ensureDefaultCompany(db, {
    organizationId: org.id,
    name: org.legalName?.trim() || org.name,
    logoUrl: org.logoUrl,
    createdByUserId: userId,
    addressLine1: org.addressLine1,
    addressLine2: org.addressLine2,
    city: org.city,
    country: org.country,
    postalCode: org.postalCode,
  });

  const nextName = org.legalName?.trim();
  await db.company.update({
    where: { id: company.id },
    data: {
      ...(nextName && (company.name === org.name || company.name === nextName)
        ? { name: nextName }
        : {}),
      ...(!company.logoUrl && org.logoUrl ? { logoUrl: org.logoUrl } : {}),
      ...(userId ? { updatedByUserId: userId } : {}),
    },
  });
  return company;
};
