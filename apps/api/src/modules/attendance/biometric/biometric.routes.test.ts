import { afterEach, describe, expect, it } from "vitest";
import { resolveAdmsEndpoint } from "./biometric.routes.js";

describe("resolveAdmsEndpoint", () => {
  const originalHost = process.env.BIOMETRIC_ADMS_HOST;
  const originalHttps = process.env.BIOMETRIC_ADMS_HTTPS;

  afterEach(() => {
    if (originalHost === undefined) delete process.env.BIOMETRIC_ADMS_HOST;
    else process.env.BIOMETRIC_ADMS_HOST = originalHost;
    if (originalHttps === undefined) delete process.env.BIOMETRIC_ADMS_HTTPS;
    else process.env.BIOMETRIC_ADMS_HTTPS = originalHttps;
  });

  it("uses BIOMETRIC_ADMS_HOST and preserves an explicit port", () => {
    process.env.BIOMETRIC_ADMS_HOST = "adms.example.com:8080";
    delete process.env.BIOMETRIC_ADMS_HTTPS;

    expect(resolveAdmsEndpoint("kaarya.mittarv.com", "https")).toEqual(
      expect.objectContaining({
        serverAddress: "adms.example.com",
        serverPort: 8080,
        protocol: "http",
        httpsRequired: false,
      }),
    );
  });

  it("honors https scheme / BIOMETRIC_ADMS_HTTPS when no port is set", () => {
    process.env.BIOMETRIC_ADMS_HOST = "https://adms.secure.example";
    delete process.env.BIOMETRIC_ADMS_HTTPS;

    expect(resolveAdmsEndpoint("localhost:4000", "http")).toEqual(
      expect.objectContaining({
        serverAddress: "adms.secure.example",
        serverPort: 443,
        protocol: "https",
        httpsRequired: true,
      }),
    );
  });

  it("recommends DNS-only adms host for mittarv app hosts when unset", () => {
    delete process.env.BIOMETRIC_ADMS_HOST;
    delete process.env.BIOMETRIC_ADMS_HTTPS;

    expect(resolveAdmsEndpoint("kaarya.mittarv.com", "https")).toEqual(
      expect.objectContaining({
        serverAddress: "adms.kaarya.mittarv.com",
        serverPort: 80,
        protocol: "http",
        httpsRequired: false,
      }),
    );
  });

  it("preserves request host/port for non-mittarv installs when unset", () => {
    delete process.env.BIOMETRIC_ADMS_HOST;
    delete process.env.BIOMETRIC_ADMS_HTTPS;

    expect(resolveAdmsEndpoint("10.0.0.5:9090", "http")).toEqual(
      expect.objectContaining({
        serverAddress: "10.0.0.5",
        serverPort: 9090,
        protocol: "http",
        httpsRequired: false,
      }),
    );
  });
});
