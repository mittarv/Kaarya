import { browserBrandLogoUrl } from "../../lib/storage/logo-keys.js";

type AddressRecord = {
  addressType: "REGISTERED_OFFICE" | "HEADQUARTERS" | "CORPORATE";
  addressLine: string;
  country: string;
  state: string | null;
  city: string | null;
  postalCode: string | null;
};

type CompanyRecord = {
  id: string;
  organizationId: string;
  name: string;
  logoUrl: string | null;
  parentCompanyName: string | null;
  status: "ACTIVE" | "INACTIVE";
  createdByUserId: string | null;
  updatedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  addresses: AddressRecord[];
};

const serializeAddress = (address: AddressRecord | null | undefined) =>
  address
    ? {
        addressLine: address.addressLine,
        country: address.country,
        state: address.state,
        city: address.city,
        postalCode: address.postalCode,
      }
    : null;

export const serializeCompany = (company: CompanyRecord) => {
  const byType = new Map(company.addresses.map((row) => [row.addressType, row]));
  return {
    id: company.id,
    organizationId: company.organizationId,
    name: company.name,
    logoUrl: browserBrandLogoUrl(company.organizationId, company.logoUrl),
    status: company.status,
    parentCompanyName: company.parentCompanyName,
    registeredOffice: serializeAddress(byType.get("REGISTERED_OFFICE")),
    headquarters: serializeAddress(byType.get("HEADQUARTERS")),
    corporate: serializeAddress(byType.get("CORPORATE")),
    createdAt: company.createdAt.toISOString(),
    updatedAt: company.updatedAt.toISOString(),
    createdByUserId: company.createdByUserId,
    updatedByUserId: company.updatedByUserId,
  };
};

export const companySnapshot = (company: ReturnType<typeof serializeCompany>) => ({
  name: company.name,
  logoUrl: company.logoUrl,
  parentCompanyName: company.parentCompanyName,
  registeredOffice: company.registeredOffice,
  headquarters: company.headquarters,
  corporate: company.corporate,
});
