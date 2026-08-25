import type { CompanyForm } from "./org";
import { emptyCompanyForm } from "./org";

const DRAFT_KEY = "hrms_company_details_draft";

/** Persist non-sensitive company details so abandoned onboarding can resume. */
export type CompanyDetailsDraft = Omit<CompanyForm, "logoDataUrl"> & {
  organizationId: string;
};

export const readCompanyDetailsDraft = (organizationId: string): CompanyForm | null => {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CompanyDetailsDraft>;
    if (parsed.organizationId !== organizationId) return null;
    const base = emptyCompanyForm();
    return {
      ...base,
      legalName: typeof parsed.legalName === "string" ? parsed.legalName : base.legalName,
      industry: typeof parsed.industry === "string" ? parsed.industry : base.industry,
      website: typeof parsed.website === "string" ? parsed.website : base.website,
      phone: typeof parsed.phone === "string" ? parsed.phone : base.phone,
      timezone: typeof parsed.timezone === "string" ? parsed.timezone : base.timezone,
      currency: typeof parsed.currency === "string" ? parsed.currency : base.currency,
      country: typeof parsed.country === "string" ? parsed.country : base.country,
      city: typeof parsed.city === "string" ? parsed.city : base.city,
      addressLine1:
        typeof parsed.addressLine1 === "string" ? parsed.addressLine1 : base.addressLine1,
      addressLine2:
        typeof parsed.addressLine2 === "string" ? parsed.addressLine2 : base.addressLine2,
      postalCode: typeof parsed.postalCode === "string" ? parsed.postalCode : base.postalCode,
      taxId: typeof parsed.taxId === "string" ? parsed.taxId : base.taxId,
      registrationNumber:
        typeof parsed.registrationNumber === "string"
          ? parsed.registrationNumber
          : base.registrationNumber,
      cin: typeof parsed.cin === "string" ? parsed.cin : base.cin,
      fiscalYearStartMonth:
        typeof parsed.fiscalYearStartMonth === "string"
          ? parsed.fiscalYearStartMonth
          : base.fiscalYearStartMonth,
      logoUrl:
        typeof parsed.logoUrl === "string" || parsed.logoUrl === null ? parsed.logoUrl : null,
      logoDataUrl: null,
    };
  } catch {
    return null;
  }
};

export const writeCompanyDetailsDraft = (organizationId: string, form: CompanyForm) => {
  try {
    const { logoDataUrl: _logoDataUrl, ...rest } = form;
    const draft: CompanyDetailsDraft = { ...rest, organizationId };
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    /* ignore quota / private mode */
  }
};

export const clearCompanyDetailsDraft = () => {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
};
