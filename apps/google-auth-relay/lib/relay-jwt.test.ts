import { exportPKCS8, generateKeyPair } from "jose";
import { beforeEach, describe, expect, it } from "vitest";
import {
  getRelayPublicJwk,
  mintRelayJwt,
  resetRelayKeyCache,
  verifyRelayJwtWithJwks,
} from "./relay-jwt";

describe("relay JWT mint and JWKS verify", () => {
  let privatePem: string;

  beforeEach(async () => {
    resetRelayKeyCache();
    const { privateKey } = await generateKeyPair("EdDSA", { extractable: true });
    privatePem = await exportPKCS8(privateKey);
  });

  it("mints a token that verifies against the JWKS document", async () => {
    const token = await mintRelayJwt({
      privateKeyPem: privatePem,
      issuer: "https://relay.example",
      tenantCallback: "https://hr.acme.com/superadmin/auth/complete",
      claims: {
        sub: "google-sub-1",
        email: "owner@acme.com",
        email_verified: true,
        name: "Owner Acme",
        hd: "acme.com",
      },
    });

    const publicJwk = await getRelayPublicJwk(privatePem);
    const verified = await verifyRelayJwtWithJwks({
      token,
      jwks: { keys: [publicJwk] },
      issuer: "https://relay.example",
      audience: "hr.acme.com",
    });

    expect(verified.payload.sub).toBe("google-sub-1");
    expect(verified.payload.email).toBe("owner@acme.com");
    expect(verified.payload.email_verified).toBe(true);
    expect(verified.payload.hd).toBe("acme.com");
    expect(typeof verified.payload.jti).toBe("string");
  });

  it("rejects audience mismatch", async () => {
    const token = await mintRelayJwt({
      privateKeyPem: privatePem,
      issuer: "https://relay.example",
      tenantCallback: "https://hr.acme.com/auth/complete",
      claims: {
        sub: "google-sub-1",
        email: "owner@acme.com",
        email_verified: true,
      },
    });
    const publicJwk = await getRelayPublicJwk(privatePem);
    await expect(
      verifyRelayJwtWithJwks({
        token,
        jwks: { keys: [publicJwk] },
        issuer: "https://relay.example",
        audience: "evil.example",
      }),
    ).rejects.toThrow();
  });
});
