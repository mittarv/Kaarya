import type { Organization } from "./types";

export type CompanyForm = {
  legalName: string;
  industry: string;
  website: string;
  phone: string;
  timezone: string;
  currency: string;
  country: string;
  city: string;
  addressLine1: string;
  addressLine2: string;
  postalCode: string;
  taxId: string;
  registrationNumber: string;
  fiscalYearStartMonth: string;
  logoUrl: string | null;
  logoDataUrl: string | null;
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

export const CURRENCY_LABELS: Record<string, string> = {
  INR: "Indian Rupee",
  USD: "US Dollar",
  EUR: "Euro",
  GBP: "British Pound",
  AED: "UAE Dirham",
  SGD: "Singapore Dollar",
};

export const emptyCompanyForm = (): CompanyForm => ({
  legalName: "",
  industry: "",
  website: "",
  phone: "",
  timezone: "Asia/Kolkata",
  currency: "INR",
  country: "",
  city: "",
  addressLine1: "",
  addressLine2: "",
  postalCode: "",
  taxId: "",
  registrationNumber: "",
  fiscalYearStartMonth: "",
  logoUrl: null,
  logoDataUrl: null,
});

export const companyFormFromOrg = (org: Organization): CompanyForm => ({
  ...emptyCompanyForm(),
  legalName: org.legalName ?? org.name ?? "",
  industry: org.industry ?? "",
  website: org.website ?? "",
  phone: org.phone ?? "",
  timezone: org.timezone || "Asia/Kolkata",
  currency: org.currency || "INR",
  country: org.country ?? "",
  city: org.city ?? "",
  addressLine1: org.addressLine1 ?? "",
  addressLine2: org.addressLine2 ?? "",
  postalCode: org.postalCode ?? "",
  taxId: org.taxId ?? "",
  registrationNumber: org.registrationNumber ?? "",
  fiscalYearStartMonth: org.fiscalYearStartMonth ? String(org.fiscalYearStartMonth) : "",
  logoUrl: org.logoUrl ?? null,
});

export const companyPayload = (form: CompanyForm) => ({
  legalName: blank(form.legalName),
  industry: blank(form.industry),
  website: blank(form.website),
  phone: blank(form.phone),
  timezone: blank(form.timezone) || "Asia/Kolkata",
  currency: blank(form.currency) || "INR",
  country: blank(form.country),
  city: blank(form.city),
  addressLine1: blank(form.addressLine1),
  addressLine2: blank(form.addressLine2),
  postalCode: blank(form.postalCode),
  taxId: blank(form.taxId),
  registrationNumber: blank(form.registrationNumber),
  fiscalYearStartMonth: form.fiscalYearStartMonth ? Number(form.fiscalYearStartMonth) : null,
});

export const readLogoFile = (file: File) =>
  new Promise<string>((resolve, reject) => {
    if (file.size > 1.5 * 1024 * 1024) {
      reject(new Error("Logo must be under 1.5 MB."));
      return;
    }
    const allowed = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
    if (!allowed.includes(file.type)) {
      reject(new Error("Logo must be a PNG, JPEG, WebP, or SVG."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read that image."));
    reader.readAsDataURL(file);
  });
