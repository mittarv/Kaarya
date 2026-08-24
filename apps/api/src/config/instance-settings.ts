import type { AuthProviderKind, SettingSource, SmtpEncryption } from "@hrms/types";
import { env } from "./env.js";

/**
 * Instance configuration resolution.
 *
 * Precedence (highest first):
 *   1. Organization database row   — per-tenant only; env cannot express it
 *   2. Environment variables       — win over the instance database row
 *   3. Instance database row
 *   4. Nothing configured
 *
 * Environment values are an overlay applied at read time, never written into
 * the database. That is intentional: Mattermost, Sentry, Gitea and Grafana all
 * treat env/config-file values as authoritative so a declaratively managed
 * deploy cannot drift from its manifest. Plane's "seed once if missing" pattern
 * does the opposite — change the Helm value, redeploy, and nothing happens —
 * which is why we diverge from it.
 *
 * When a field is sourced from the environment the admin UI must render it
 * read-only (`isEditable: false`). Accepting an edit that cannot stick is worse
 * than greying the field out.
 */

export type { SettingSource };

export interface FieldMeta {
  source: SettingSource;
  isEditable: boolean;
}

export interface ResolvedEmailSettings {
  host: string;
  port: number;
  encryption: SmtpEncryption;
  username: string | null;
  /** Present only when the caller needs to send. Never returned to the UI. */
  password: string | null;
  fromEmail: string;
  fromName: string | null;
  isEnabled: boolean;
  isPasswordConfigured: boolean;
  source: SettingSource;
  isEditable: boolean;
}

export interface ResolvedAuthProviderSettings {
  provider: AuthProviderKind;
  clientId: string;
  /** Present only when the caller needs to exchange tokens. Never returned to the UI. */
  clientSecret: string | null;
  allowedDomains: string[];
  isEnabled: boolean;
  isSecretConfigured: boolean;
  source: SettingSource;
  isEditable: boolean;
}

/** Shape of a decrypted instance_email_settings row (or null if none exists). */
export interface StoredEmailSettings {
  host: string;
  port: number;
  encryption: SmtpEncryption;
  username: string | null;
  password: string | null;
  fromEmail: string;
  fromName: string | null;
  isEnabled: boolean;
}

/** Shape of a decrypted instance_auth_providers row (or null if none exists). */
export interface StoredAuthProviderSettings {
  provider: AuthProviderKind;
  clientId: string;
  clientSecret: string | null;
  allowedDomains: string | null;
  isEnabled: boolean;
}

export function isSmtpConfiguredByEnv(): boolean {
  return env.SMTP_HOST !== undefined;
}

export function isGoogleAuthConfiguredByEnv(): boolean {
  return env.GOOGLE_CLIENT_ID !== undefined;
}

/**
 * Resolve instance-level email settings. Callers that need organization-level
 * settings should load the org row first and only fall through here when it is
 * absent.
 */
export function resolveInstanceEmailSettings(
  stored: StoredEmailSettings | null,
): ResolvedEmailSettings | null {
  if (isSmtpConfiguredByEnv()) {
    // Zod already requires SMTP_FROM_EMAIL when SMTP_HOST is set.
    return {
      host: env.SMTP_HOST!,
      port: env.SMTP_PORT ?? 587,
      encryption: env.SMTP_ENCRYPTION ?? "STARTTLS",
      username: env.SMTP_USERNAME ?? null,
      password: env.SMTP_PASSWORD ?? null,
      fromEmail: env.SMTP_FROM_EMAIL!,
      fromName: env.SMTP_FROM_NAME ?? null,
      isEnabled: true,
      isPasswordConfigured: env.SMTP_PASSWORD !== undefined,
      source: "environment",
      isEditable: false,
    };
  }

  if (stored === null) {
    return null;
  }

  return {
    ...stored,
    isPasswordConfigured: stored.password !== null,
    source: "database",
    isEditable: true,
  };
}

export function resolveInstanceGoogleAuthSettings(
  stored: StoredAuthProviderSettings | null,
): ResolvedAuthProviderSettings | null {
  if (isGoogleAuthConfiguredByEnv()) {
    return {
      provider: "GOOGLE",
      clientId: env.GOOGLE_CLIENT_ID!,
      clientSecret: env.GOOGLE_CLIENT_SECRET ?? null,
      allowedDomains: splitDomains(env.GOOGLE_ALLOWED_DOMAINS),
      isEnabled: true,
      isSecretConfigured: env.GOOGLE_CLIENT_SECRET !== undefined,
      source: "environment",
      isEditable: false,
    };
  }

  if (stored === null) {
    return null;
  }

  return {
    provider: stored.provider,
    clientId: stored.clientId,
    clientSecret: stored.clientSecret,
    allowedDomains: splitDomains(stored.allowedDomains),
    isEnabled: stored.isEnabled,
    isSecretConfigured: stored.clientSecret !== null,
    source: "database",
    isEditable: true,
  };
}

/**
 * Public-facing view of email settings. Secrets are replaced with flags so the
 * response is safe to send to the admin UI.
 */
export function toPublicEmailSettings(
  resolved: ResolvedEmailSettings,
): Omit<ResolvedEmailSettings, "password"> {
  const { password: _password, ...publicView } = resolved;
  return publicView;
}

export function toPublicAuthProviderSettings(
  resolved: ResolvedAuthProviderSettings,
): Omit<ResolvedAuthProviderSettings, "clientSecret"> {
  const { clientSecret: _clientSecret, ...publicView } = resolved;
  return publicView;
}

function splitDomains(value: string | null | undefined): string[] {
  if (value === undefined || value === null || value.trim().length === 0) {
    return [];
  }
  return value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
}
