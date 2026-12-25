import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { env } from "../../config/env.js";
import { relayCallbackMatches, verifyRelayAuthToken, webAuthAudience } from "./relay-token.js";

const { privateKey, publicKey } = await generateKeyPair("EdDSA");
const jwk = { ...(await exportJWK(publicKey)), kid: "test", alg: "EdDSA" };
const server = createServer((_req, res) => {
  res.setHeader("content-type", "application/json").end(JSON.stringify({ keys: [jwk] }));
}).listen(0, "127.0.0.1");
const issuerBefore = env.googleAuthRelay.issuer;

const token = (claims: object) =>
  new SignJWT({ email: "owner@example.com", email_verified: true, ...claims })
    .setProtectedHeader({ alg: "EdDSA", kid: "test" })
    .setIssuer(env.googleAuthRelay.issuer)
    .setAudience(webAuthAudience())
    .setSubject("google-1")
    .setJti(crypto.randomUUID())
    .setExpirationTime("90s")
    .sign(privateKey);

describe("verifyRelayAuthToken", () => {
  beforeAll(async () => {
    if (!server.listening) await once(server, "listening");
    env.googleAuthRelay.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    env.googleAuthRelay.issuer = issuerBefore;
    server.close();
  });

  it("reads which sign-in the relay is answering", async () => {
    expect((await verifyRelayAuthToken(await token({ nonce: "sign-in-1" }))).nonce).toBe(
      "sign-in-1",
    );
    expect((await verifyRelayAuthToken(await token({}))).nonce).toBeNull();
  });

  it("reads the callback the relay bound", async () => {
    const callback = "http://localhost:3000/login/google/callback";

    expect(
      (await verifyRelayAuthToken(await token({ tenant_callback: callback }))).tenantCallback,
    ).toBe(callback);
    expect((await verifyRelayAuthToken(await token({}))).tenantCallback).toBeNull();
  });

  it("treats a trailing slash as the same callback", () => {
    expect(
      relayCallbackMatches(
        "http://localhost:3000/superadmin/auth/complete/",
        "http://localhost:3000/superadmin/auth/complete",
      ),
    ).toBe(true);
    expect(
      relayCallbackMatches(
        "http://localhost:3000/login/google/callback",
        "http://localhost:3000/superadmin/auth/complete",
      ),
    ).toBe(false);
  });
});
