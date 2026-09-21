import { describe, expect, it } from "vitest";
import { signStateJwt, verifyStateJwt } from "./state";

const secret = "test-state-signing-secret-32chars!!";

describe("oauth state JWT", () => {
  it("signs and verifies claims", async () => {
    const token = await signStateJwt(
      {
        tenant_id: "t1",
        tenant_callback: "https://hr.acme.com/auth/complete",
        nonce: "n1",
      },
      secret,
    );
    const claims = await verifyStateJwt(token, secret);
    expect(claims.tenant_id).toBe("t1");
    expect(claims.tenant_callback).toBe("https://hr.acme.com/auth/complete");
    expect(claims.nonce).toBe("n1");
  });

  it("rejects a tampered payload", async () => {
    const token = await signStateJwt(
      {
        tenant_id: "t1",
        tenant_callback: "https://hr.acme.com/auth/complete",
      },
      secret,
    );
    const [header, payload, signature] = token.split(".");
    const json = JSON.parse(Buffer.from(payload!, "base64url").toString("utf8")) as Record<
      string,
      unknown
    >;
    json.tenant_callback = "https://evil.example/auth/complete";
    const tampered = `${header}.${Buffer.from(JSON.stringify(json)).toString("base64url")}.${signature}`;
    await expect(verifyStateJwt(tampered, secret)).rejects.toThrow();
  });

  it("rejects an expired token", async () => {
    const token = await signStateJwt(
      {
        tenant_id: "t1",
        tenant_callback: "https://hr.acme.com/auth/complete",
      },
      secret,
      "0s",
    );
    await expect(verifyStateJwt(token, secret)).rejects.toThrow();
  });
});
