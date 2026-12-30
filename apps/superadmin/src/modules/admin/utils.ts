import type { Organization } from "../../lib/types";

export type OrgRow = Organization & {
  modules: Array<{ moduleId: string; enabled: boolean }>;
  memberships: Array<{
    user: { id?: string; email: string; firstName: string; lastName: string };
  }>;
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
  storedInDatabase?: boolean;
};

export type GoogleForm = {
  clientId: string;
  clientSecret: string;
  secretSet: boolean;
  isEditable: boolean;
  googleOAuthMode: "relay" | "own";
  relayConfigured: boolean;
  fallbackActive: boolean;
  fallbackReason: string | null;
};

export const emptyGoogle = (): GoogleForm => ({
  clientId: "",
  clientSecret: "",
  secretSet: false,
  isEditable: true,
  googleOAuthMode: "relay",
  relayConfigured: false,
  fallbackActive: false,
  fallbackReason: null,
});

export const emptySmtp = (): SmtpForm => ({
  host: "smtp.gmail.com",
  port: "587",
  username: "",
  password: "",
  fromEmail: "",
  fromName: "Kaarya",
  passwordSet: false,
  isEditable: true,
  storedInDatabase: false,
});

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

export const orgStatusLabel = (status: string) => {
  if (status === "SUSPENDED") return "Paused";
  // if (status === "SUSPENDED") return "Stopped";
  if (status === "INACTIVE") return "Inactive";
  return "Active";
};

export type EntityAdmin = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
};

export const adminDisplayName = (user: { firstName: string; lastName: string; email: string }) =>
  `${user.firstName} ${user.lastName}`.trim() || user.email;

export const adminLine = (user: { firstName: string; lastName: string; email: string }) =>
  `Admin: ${adminDisplayName(user)} · ${user.email}`;

export const uniqueEntityAdmins = (orgs: OrgRow[]): EntityAdmin[] => {
  const map = new Map<string, EntityAdmin>();
  for (const org of orgs) {
    for (const membership of org.memberships ?? []) {
      const user = membership.user;
      if (!user?.email) continue;
      const id = user.id || user.email;
      if (!map.has(id)) {
        map.set(id, {
          id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
        });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) =>
    adminDisplayName(a).localeCompare(adminDisplayName(b)),
  );
};
