import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * instance-settings reads `env` at call time. Vitest's module mock lets each
 * case set the overlay without rebooting the process.
 */
async function loadWithEnv(overrides: Record<string, unknown>) {
  vi.resetModules();
  vi.doMock("./env.js", () => ({
    env: {
      NODE_ENV: "test",
      PORT: 4000,
      DATABASE_URL: "mysql://hrms:hrms@localhost:3306/hrms",
      JWT_SECRET: "x".repeat(32),
      ACCESS_TOKEN_TTL: "15m",
      REFRESH_TOKEN_TTL_DAYS: 30,
      CONFIG_ENCRYPTION_KEY: "a".repeat(64),
      WEB_APP_URL: "http://localhost:3000",
      ADMIN_APP_URL: "http://localhost:3001",
      ...overrides,
    },
  }));
  return import("./instance-settings.js");
}

afterEach(() => {
  vi.resetModules();
  vi.doUnmock("./env.js");
});

const storedEmail = {
  host: "smtp.db.example",
  port: 465,
  encryption: "TLS" as const,
  username: "db-user",
  password: "db-secret",
  fromEmail: "db@example.com",
  fromName: "DB Sender",
  isEnabled: true,
};

describe("resolveInstanceEmailSettings", () => {
  it("returns null when neither env nor database has settings", async () => {
    const { resolveInstanceEmailSettings } = await loadWithEnv({});
    expect(resolveInstanceEmailSettings(null)).toBeNull();
  });

  it("uses the database row when env is unset", async () => {
    const { resolveInstanceEmailSettings } = await loadWithEnv({});
    const resolved = resolveInstanceEmailSettings(storedEmail);
    expect(resolved).toMatchObject({
      host: "smtp.db.example",
      source: "database",
      isEditable: true,
      isPasswordConfigured: true,
    });
  });

  it("lets environment win over the database and marks fields read-only", async () => {
    const { resolveInstanceEmailSettings } = await loadWithEnv({
      SMTP_HOST: "localhost",
      SMTP_PORT: 1025,
      SMTP_ENCRYPTION: "NONE",
      SMTP_FROM_EMAIL: "noreply@localhost",
      SMTP_PASSWORD: "mailpit-unused",
    });
    const resolved = resolveInstanceEmailSettings(storedEmail);
    expect(resolved).toMatchObject({
      host: "localhost",
      port: 1025,
      fromEmail: "noreply@localhost",
      source: "environment",
      isEditable: false,
      isEnabled: true,
      isPasswordConfigured: true,
    });
    // The database password must not leak through when env wins.
    expect(resolved?.password).toBe("mailpit-unused");
  });
});

describe("toPublicEmailSettings", () => {
  it("strips the password before the response leaves the API", async () => {
    const { resolveInstanceEmailSettings, toPublicEmailSettings } = await loadWithEnv({
      SMTP_HOST: "localhost",
      SMTP_FROM_EMAIL: "noreply@localhost",
      SMTP_PASSWORD: "secret",
    });
    const resolved = resolveInstanceEmailSettings(null);
    expect(resolved).not.toBeNull();
    const publicView = toPublicEmailSettings(resolved!);
    expect(publicView).not.toHaveProperty("password");
    expect(publicView.isPasswordConfigured).toBe(true);
  });
});

describe("resolveInstanceGoogleAuthSettings", () => {
  it("parses comma-separated allowed domains from env", async () => {
    const { resolveInstanceGoogleAuthSettings } = await loadWithEnv({
      GOOGLE_CLIENT_ID: "client.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: "secret",
      GOOGLE_ALLOWED_DOMAINS: "Acme.com, acme.co.uk ",
    });
    const resolved = resolveInstanceGoogleAuthSettings(null);
    expect(resolved).toMatchObject({
      provider: "GOOGLE",
      source: "environment",
      isEditable: false,
      allowedDomains: ["acme.com", "acme.co.uk"],
    });
  });
});
