export type SanitizedSmtpSettings = {
  configured: boolean;
  source: "environment" | "database" | null;
  isEditable: boolean;
  host: string;
  port: number;
  username: string;
  fromEmail: string;
  fromName: string;
  passwordSet: boolean;
  storedInDatabase: boolean;
};

export function serializeSmtpSettings(
  config: {
    source?: "environment" | "database" | null;
    host?: string;
    port?: number;
    username?: string;
    fromEmail?: string;
    fromName?: string;
    password?: string;
  } | null,
  storedInDatabase = false,
): SanitizedSmtpSettings {
  const fromEnvironment = config?.source === "environment";
  return {
    configured: Boolean(config),
    source: config?.source ?? null,
    isEditable: !fromEnvironment,
    host: config?.host ?? "smtp.gmail.com",
    port: config?.port ?? 587,
    username: config?.username ?? "",
    fromEmail: config?.fromEmail ?? "",
    fromName: config?.fromName ?? "Kaarya",
    passwordSet: Boolean(config?.password),
    storedInDatabase,
  };
}

