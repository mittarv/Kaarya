import type { Organization } from "../../lib/types";

export type OrgRow = Organization & {
  modules: Array<{ moduleId: string; enabled: boolean }>;
  memberships: Array<{ user: { email: string; firstName: string; lastName: string } }>;
  invites: Array<{ email: string }>;
};

export type SmtpForm = {
  host: string;
  port: string;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
  passwordSet: boolean;
  isEditable: boolean;
};

export type GoogleForm = {
  clientId: string;
  clientSecret: string;
  secretSet: boolean;
};

export const emptyGoogle = (): GoogleForm => ({
  clientId: "",
  clientSecret: "",
  secretSet: false,
});

export const emptySmtp = (): SmtpForm => ({
  host: "smtp.gmail.com",
  port: "587",
  username: "",
  password: "",
  fromEmail: "",
  fromName: "MittArv HRMS",
  passwordSet: false,
  isEditable: true,
});

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

export const schemeColor = (org: OrgRow, key: string, fallback: string) => {
  const tokens = org.colorScheme?.tokens;
  return tokens?.find((token) => token.key === key)?.value || fallback;
};

export const orgStatusLabel = (status: string) => {
  if (status === "SUSPENDED") return "Paused";
  // if (status === "SUSPENDED") return "Stopped";
  if (status === "INACTIVE") return "Inactive";
  return "Active";
};

export const authLabelForOrg = (org: OrgRow) => {
  if (org.googleLoginEnabled && org.passwordLoginEnabled) return "Google + password";
  if (org.googleLoginEnabled) return "Google only";
  return "Email & password";
};
