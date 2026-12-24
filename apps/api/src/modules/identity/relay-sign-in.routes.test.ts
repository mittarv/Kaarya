import { once } from "node:events";
import type { AddressInfo } from "node:net";
import cookieParser from "cookie-parser";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { completeOwner, sharesHost, relaySource } = vi.hoisted(() => ({
  completeOwner: vi.fn(),
  sharesHost: { value: true },
  relaySource: { value: "web" },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: {} }));
vi.mock("./instance-google.js", () => ({
  instanceGoogleStartUrl: vi.fn(async () => ({
    ok: true,
    url: "https://relay.test",
    mode: "relay",
  })),
  completeInstanceGoogle: vi.fn(),
  isOrgAdminGoogleAvailable: vi.fn(),
}));
vi.mock("./org-admin-relay-login.js", () => ({ completeOrgAdminGoogleLogin: completeOwner }));
vi.mock("./relay-token.js", () => ({
  relayAudienceIsShared: () => sharesHost.value,
  splitDisplayName: () => ({ firstName: "First", lastName: "Owner" }),
  verifyRelayAuthToken: vi.fn(async () => ({
    sub: "google-1",
    email: "owner@example.com",
    name: "First Owner",
    picture: null,
    source: relaySource.value,
  })),
}));

const { default: identityRouter } = await import("./identity.routes.js");

const app = express().use(cookieParser(), express.json()).use("/api/auth", identityRouter);
const server = app.listen(0, "127.0.0.1");
let base = "";

const post = (path: string, body: object, cookie = "") =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
const cookieFrom = (res: Response) => (res.headers.get("set-cookie") ?? "").split(";")[0]!;
const sourceUsed = () => completeOwner.mock.calls[0]?.[1]?.source;

beforeAll(async () => {
  if (!server.listening) await once(server, "listening");
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/auth`;
});
afterAll(() => server.close());

describe("relay sign-in when both apps share one host", () => {
  beforeEach(() => {
    completeOwner.mockReset().mockResolvedValue({ status: 200, data: {} });
    sharesHost.value = true;
    relaySource.value = "web";
  });

  it("finishes as superadmin when it started on the superadmin page", async () => {
    const cookie = cookieFrom(await post("/google/instance/start", {}));
    await post("/complete", { token: "relay" }, cookie);

    expect(sourceUsed()).toBe("superadmin");
  });

  it("stays an employee sign-in without a superadmin start", async () => {
    await post("/complete", { token: "relay" });

    expect(sourceUsed()).toBe("web");
  });

  it("does not trust an altered cookie", async () => {
    const cookie = cookieFrom(await post("/google/instance/start", {}));
    await post("/complete", { token: "relay" }, `${cookie}x`);

    expect(sourceUsed()).not.toBe("superadmin");
  });

  it("forgets the superadmin start once an employee sign-in starts", async () => {
    const byQuery = await fetch(`${base}/google/start?audience=instance&source=web`);
    const byBody = await post("/google/instance/start", { source: "web" });

    expect(cookieFrom(byQuery)).toBe("hrms_google_entity=");
    expect(cookieFrom(byBody)).toBe("hrms_google_entity=");
  });

  it("keeps the relay's answer when the apps have separate hosts", async () => {
    sharesHost.value = false;
    const cookie = cookieFrom(await post("/google/instance/start", {}));
    await post("/complete", { token: "relay" }, cookie);

    expect(sourceUsed()).not.toBe("superadmin");
  });
});
