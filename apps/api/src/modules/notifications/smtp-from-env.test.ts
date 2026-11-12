import { describe, expect, it } from "vitest";
import { smtpFromEnvironment } from "./smtp-from-env.js";
import { serializeSmtpSettings } from "../instance/serialize-smtp.js";

describe("smtpFromEnvironment", () => {
  const base = {
    port: 1025,
    user: "",
    pass: "",
    fromEmail: "",
    fromName: "Kaarya",
  };

  it("uses env when SMTP_HOST is set even without credentials", () => {
    expect(smtpFromEnvironment({ ...base, host: "localhost" })).toEqual({
      host: "localhost",
      port: 1025,
      username: "",
      password: "",
      fromEmail: "",
      fromName: "Kaarya",
    });
  });

  it("falls through when host and credentials are both unset", () => {
    expect(smtpFromEnvironment({ ...base, host: undefined })).toBeNull();
  });

  it("still overlays env when only username and password are set", () => {
    expect(
      smtpFromEnvironment({
        ...base,
        host: undefined,
        port: 587,
        user: "alerts@karya.com",
        pass: "secret",
        fromEmail: "alerts@karya.com",
      }),
    ).toMatchObject({
      host: "smtp.gmail.com",
      username: "alerts@karya.com",
      password: "secret",
    });
  });

  it("never returns raw password in sanitized client responses", () => {
    const rawSmtp = {
      source: "database" as const,
      host: "smtp.example.com",
      port: 587,
      username: "alerts@example.com",
      password: "super-secret-password-12345",
      fromEmail: "alerts@example.com",
      fromName: "Kaarya",
    };

    const sanitizedResponse = serializeSmtpSettings(rawSmtp, true);

    expect(sanitizedResponse).not.toHaveProperty("password");
    expect(sanitizedResponse.passwordSet).toBe(true);
    expect(sanitizedResponse.host).toBe("smtp.example.com");
    expect(sanitizedResponse.isEditable).toBe(true);
    expect(sanitizedResponse.storedInDatabase).toBe(true);
  });
});
