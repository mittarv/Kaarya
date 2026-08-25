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
  parentCompanyId: string | null;
  status: "ACTIVE" | "INACTIVE";
  createdByUserId: string | null;
  updatedByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
  addresses: AddressRecord[];
  parent?: { id: string; name: string } | null;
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
    logoUrl: company.logoUrl,
    status: company.status,
    parentCompanyId: company.parentCompanyId,
    parentCompany: company.parent ? { id: company.parent.id, name: company.parent.name } : null,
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
  parentCompanyId: company.parentCompanyId,
  registeredOffice: company.registeredOffice,
  headquarters: company.headquarters,
  corporate: company.corporate,
});
