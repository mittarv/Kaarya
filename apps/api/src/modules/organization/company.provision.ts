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

type OrgProfileSync = {
  organizationId: string;
  legalName?: string | null;
  logoUrl?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  country?: string | null;
  postalCode?: string | null;
  userId?: string | null;
};

/** Copy organization profile fields onto the primary company / registered office. */
export const syncPrimaryCompanyFromOrgProfile = async (db: Db, input: OrgProfileSync) => {
  const line = [input.addressLine1, input.addressLine2].filter(Boolean).join("\n").trim();
  const country = mappedCountry(input.country);
  const hasAddress = Boolean(country && line);

  let company = await db.company.findFirst({
    where: { organizationId: input.organizationId },
    orderBy: { createdAt: "asc" },
    include: {
      addresses: {
        where: { addressType: "REGISTERED_OFFICE" },
        take: 1,
      },
    },
  });

  if (!company) {
    return ensureDefaultCompany(db, {
      organizationId: input.organizationId,
      name: input.legalName?.trim() || "Company",
      logoUrl: input.logoUrl,
      createdByUserId: input.userId,
      addressLine1: input.addressLine1,
      addressLine2: input.addressLine2,
      city: input.city,
      country: input.country,
      postalCode: input.postalCode,
    });
  }

  const companyUpdate: {
    name?: string;
    logoUrl?: string | null;
    updatedByUserId?: string | null;
  } = {};
  if (input.legalName?.trim()) {
    companyUpdate.name = input.legalName.trim();
  }
  if (input.logoUrl !== undefined) {
    companyUpdate.logoUrl = input.logoUrl;
  }
  if (input.userId) {
    companyUpdate.updatedByUserId = input.userId;
  }
  if (Object.keys(companyUpdate).length) {
    company = await db.company.update({
      where: { id: company.id },
      data: companyUpdate,
      include: {
        addresses: {
          where: { addressType: "REGISTERED_OFFICE" },
          take: 1,
        },
      },
    });
  }

  if (!hasAddress) {
    return company;
  }

  const addressData = {
    addressLine: line,
    country: country!,
    city: input.city?.trim() || null,
    postalCode: input.postalCode?.trim() || null,
  };
  const registered = company.addresses[0];
  if (registered) {
    await db.companyAddress.update({
      where: { id: registered.id },
      data: addressData,
    });
  } else {
    await db.companyAddress.create({
      data: {
        companyId: company.id,
        addressType: "REGISTERED_OFFICE",
        ...addressData,
      },
    });
  }

  return company;
};
