import type { Organization } from "./types";

export type CompanyForm = {
  legalName: string;
  industry: string;
  website: string;
  phone: string;
  timezone: string;
  currency: string;
  country: string;
  operatingCountry: string;
  city: string;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;
  taxId: string;
  registrationNumber: string;
  cin: string;
  fiscalYearStartMonth: string;
  logoUrl: string | null;
  logoFile: File | null;
};

const blank = (value: string) => value.trim() || null;

export const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
  "UTC",
];

export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "SGD"];

export const emptyCompanyForm = (): CompanyForm => ({
  legalName: "",
  industry: "",
  website: "",
  phone: "",
  timezone: "",
  currency: "",
  country: "",
  operatingCountry: "",
  city: "",
  addressLine1: "",
  addressLine2: "",
  postalCode: "",
  taxId: "",
  registrationNumber: "",
  cin: "",
  fiscalYearStartMonth: "",
  logoUrl: null,
  logoFile: null,
});

export const companyFormFromOrg = (org: Organization): CompanyForm => ({
  ...emptyCompanyForm(),
  legalName: org.legalName ?? org.name ?? "",
  industry: org.industry ?? "",
  website: org.website ?? "",
  phone: org.phone ?? "",
  timezone: org.timezone ?? "",
  currency: org.currency ?? "",
  country: org.country ?? "",
  operatingCountry: org.operatingCountry ?? "",
  city: org.city ?? "",
  addressLine1: org.addressLine1 ?? "",
  addressLine2: org.addressLine2 ?? "",
  postalCode: org.postalCode ?? "",
  taxId: org.taxId ?? "",
  registrationNumber: org.registrationNumber ?? "",
  cin: org.cin ?? org.registrationNumber ?? "",
  fiscalYearStartMonth: org.fiscalYearStartMonth ? String(org.fiscalYearStartMonth) : "",
  logoUrl: org.logoUrl ?? null,
});

export const companyPayload = (form: CompanyForm) => ({
  legalName: blank(form.legalName),
  industry: blank(form.industry),
  website: blank(form.website),
  phone: blank(form.phone),
  timezone: blank(form.timezone),
  currency: blank(form.currency),
  country: blank(form.country),
  operatingCountry: blank(form.operatingCountry),
  city: blank(form.city),
  addressLine1: blank(form.addressLine1),
  addressLine2: blank(form.addressLine2),
  postalCode: blank(form.postalCode),
  taxId: blank(form.taxId),
  registrationNumber: blank(form.registrationNumber) || blank(form.cin),
  cin: blank(form.cin),
  fiscalYearStartMonth: form.fiscalYearStartMonth ? Number(form.fiscalYearStartMonth) : null,
});

export const validateLogoFile = (file: File, kind: "logo" | "photo" = "logo") => {
  const noun = kind === "photo" ? "Photo" : "Logo";
  if (file.size > 1.5 * 1024 * 1024) {
    throw new Error(`${noun} must be under 1.5 MB.`);
  }
  const allowed = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
  if (!allowed.includes(file.type)) {
    throw new Error(`${noun} must be a PNG, JPEG, WebP, or SVG.`);
  }
};
