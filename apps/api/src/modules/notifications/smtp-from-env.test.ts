import { describe, expect, it } from "vitest";
import { smtpFromEnvironment } from "./smtp-from-env.js";

describe("smtpFromEnvironment", () => {
  const base = {
    port: 1025,
    user: "",
    pass: "",
    fromEmail: "",
    fromName: "MittArv HRMS",
  };

  it("uses env when SMTP_HOST is set even without credentials", () => {
    expect(smtpFromEnvironment({ ...base, host: "localhost" })).toEqual({
      host: "localhost",
      port: 1025,
      username: "",
      password: "",
      fromEmail: "",
      fromName: "MittArv HRMS",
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
        user: "alerts@mittarv.com",
        pass: "secret",
        fromEmail: "alerts@mittarv.com",
      }),
    ).toMatchObject({
      host: "smtp.gmail.com",
      username: "alerts@mittarv.com",
      password: "secret",
    });
  });
});
