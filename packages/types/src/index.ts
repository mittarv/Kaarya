/**
 * Wire types shared between the API and both frontends.
 *
 * These describe what crosses the network, which is not the same as the
 * database shape: responses pass through a permission-aware serializer, so any
 * field gated by a permission is optional here even when the column is NOT NULL.
 */

export type OrganizationStatus = "ACTIVE" | "SUSPENDED";
export type MemberStatus = "ACTIVE" | "INVITED" | "SUSPENDED";
export type EntityStatus = "ACTIVE" | "ARCHIVED";
export type SmtpEncryption = "NONE" | "STARTTLS" | "TLS";
export type AuthProviderKind = "GOOGLE";
export type DataScope = "ALL" | "SELF";

/**
 * Where a resolved instance setting came from. Environment wins over the
 * database; when `source` is `"environment"` the admin UI must render the
 * field read-only.
 */
export type SettingSource = "environment" | "database";

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface HealthResponse {
  status: string;
  uptime?: number;
  database?: string;
}

/** Returned unauthenticated so the frontend knows whether to show first-run setup. */
export interface InstanceInfo {
  isSetupDone: boolean;
  instanceName: string | null;
  allowSignup: boolean;
  allowOrgCreationByUsers: boolean;
  /** True when instance SMTP is configured via env or database. */
  isSmtpConfigured: boolean;
}

export interface CurrentUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  avatarUrl: string | null;
  isInstanceAdmin: boolean;
}

export interface Organization {
  id: string;
  name: string;
  slug: string;
  status: OrganizationStatus;
  logoUrl: string | null;
  createdAt: string;
}

export interface EntityRegistration {
  id: string;
  type: string;
  value: string;
}

export interface Entity {
  id: string;
  organizationId: string;
  legalName: string;
  displayName: string | null;
  code: string;
  countryCode: string;
  currencyCode: string;
  timezone: string;
  fiscalYearStartMonth: number;
  status: EntityStatus;
  registrations: EntityRegistration[];
}

/**
 * Secrets are never returned. `isPasswordConfigured` tells the UI whether a
 * value exists so it can show "configured" instead of an empty field.
 *
 * When `source` is `"environment"`, `isEditable` is false and the superadmin UI
 * must render the fields read-only — accepting an edit that cannot stick is
 * worse than greying them out.
 */
export interface EmailSettings {
  host: string;
  port: number;
  encryption: SmtpEncryption;
  username: string | null;
  fromEmail: string;
  fromName: string | null;
  isEnabled: boolean;
  isPasswordConfigured: boolean;
  lastTestedAt: string | null;
  lastTestError: string | null;
  source: SettingSource;
  isEditable: boolean;
}

export interface AuthProviderSettings {
  provider: AuthProviderKind;
  clientId: string;
  allowedDomains: string[];
  isEnabled: boolean;
  isSecretConfigured: boolean;
  source: SettingSource;
  isEditable: boolean;
}

export interface Permission {
  key: string;
  resource: string;
  action: string;
  label: string;
  category: string;
  isSensitive: boolean;
}

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  isDefault: boolean;
  rank: number;
  permissions: { key: string; scope: DataScope }[];
}
