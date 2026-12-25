import { once } from "node:events";
import type { AddressInfo } from "node:net";
import cookieParser from "cookie-parser";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const SUPERADMIN_CALLBACK = "http://localhost:3000/superadmin/auth/complete";
const WEB_CALLBACK = "http://localhost:3000/login/google/callback";

const { completeOwner, sharesHost, relaySource, relayNonce, relayCallback } = vi.hoisted(() => ({
  completeOwner: vi.fn(),
  relayNonce: { value: null as string | null },
  relayCallback: { value: null as string | null },
  sharesHost: { value: true },
  relaySource: { value: "web" },
}));

vi.mock("../../lib/prisma.js", () => ({ prisma: {} }));
vi.mock("./instance-google.js", () => ({
  instanceGoogleStartUrl: vi.fn(async () => ({
    ok: true,
    url: "https://relay.test",
    mode: "relay",
    nonce: crypto.randomUUID(),
  })),
  completeInstanceGoogle: vi.fn(),
  isOrgAdminGoogleAvailable: vi.fn(),
}));
vi.mock("./org-admin-relay-login.js", () => ({ completeOrgAdminGoogleLogin: completeOwner }));
vi.mock("./relay-token.js", () => ({
  relayAudienceIsShared: () => sharesHost.value,
  orgAdminAuthCompleteUrl: () => "http://localhost:3000/superadmin/auth/complete",
  relayCallbackMatches: (claim: string, expected: string) =>
    claim.replace(/\/+$/, "") === expected.replace(/\/+$/, ""),
  splitDisplayName: () => ({ firstName: "First", lastName: "Owner" }),
  verifyRelayAuthToken: vi.fn(async () => ({
    sub: "google-1",
    email: "owner@example.com",
    name: "First Owner",
    picture: null,
    source: relaySource.value,
    nonce: relayNonce.value,
    tenantCallback: relayCallback.value,
  })),
}));

const { default: identityRouter } = await import("./identity.routes.js");
const { readGoogleState, signGoogleState } = await import("../../lib/crypto.js");

const app = express().use(cookieParser(), express.json()).use("/api/auth", identityRouter);
const server = app.listen(0, "127.0.0.1");
let base = "";

const post = (path: string, body: object, cookie = "") =>
  fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
type Started = { data: { relayContext: string } };
const start = async (source: "superadmin" | "web") => {
  const res = await post("/google/instance/start", { source });
  return ((await res.json()) as Started).data.relayContext;
};
/** Completes with the relay's reply to `answers`, which is the same sign-in unless a test says so. */
const complete = (relayContext?: string, cookie = "", answers = relayContext) => {
  relayNonce.value = (answers && readGoogleState(answers)?.nonce) || crypto.randomUUID();
  return post("/complete", { token: "relay", relayContext }, cookie);
};
const sourcesUsed = () => completeOwner.mock.calls.map((call) => call[1].source);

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
    relayCallback.value = null;
  });

  it("finishes as superadmin when it started on the superadmin page", async () => {
    relayCallback.value = SUPERADMIN_CALLBACK;
    await complete(await start("superadmin"));

    expect(sourcesUsed()).toEqual(["superadmin"]);
  });

  it("stays an employee sign-in without a superadmin start", async () => {
    await complete();

    expect(sourcesUsed()).toEqual(["web"]);
  });

  it.each([
    ["superadmin", "web"],
    ["web", "superadmin"],
  ] as const)("keeps overlapping sign-ins apart (%s started first)", async (first, second) => {
    const firstContext = await start(first);
    const secondContext = await start(second);

    relayCallback.value = second === "superadmin" ? SUPERADMIN_CALLBACK : WEB_CALLBACK;
    await complete(secondContext);
    relayCallback.value = first === "superadmin" ? SUPERADMIN_CALLBACK : WEB_CALLBACK;
    await complete(firstContext);

    expect(sourcesUsed()).toEqual([second, first]);
  });

  it("rejects a relay reply that belongs to another sign-in", async () => {
    const superadminContext = await start("superadmin");
    const webContext = await start("web");

    expect((await complete(superadminContext, "", webContext)).status).toBe(400);
    sharesHost.value = false;
    relaySource.value = "superadmin";
    expect((await complete(superadminContext, "", webContext)).status).toBe(400);
    expect(sourcesUsed()).toEqual([]);
  });

  it("refuses superadmin from a relay that does not name the sign-in", async () => {
    const context = await start("superadmin");
    relayNonce.value = null;
    const res = await post("/complete", { token: "relay", relayContext: context });

    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/out of date/);
    expect(sourcesUsed()).toEqual([]);
  });

  it("ignores another tab's entity sign-in cookie", async () => {
    const entity = signGoogleState({ audience: "org", orgId: "org-1", source: "web" });
    const cookie = `hrms_google_entity=${entity}`;

    relayCallback.value = SUPERADMIN_CALLBACK;
    await complete(await start("superadmin"), cookie);
    relayCallback.value = WEB_CALLBACK;
    await complete(await start("web"), cookie);

    expect(sourcesUsed()).toEqual(["superadmin", "web"]);
  });

  it("never decides superadmin from a cookie", async () => {
    await complete(undefined, `hrms_google_entity=${await start("superadmin")}`);

    expect(sourcesUsed()).not.toContain("superadmin");
  });

  it("accepts each start once, and never an altered one", async () => {
    const context = await start("superadmin");
    relayCallback.value = SUPERADMIN_CALLBACK;

    expect((await complete(`${context}x`)).status).toBe(400);
    expect((await complete(context)).status).toBe(200);
    expect((await complete(context)).status).toBe(400);
    expect(sourcesUsed()).toEqual(["superadmin"]);
  });

  it("keeps the relay's answer when the apps have separate hosts", async () => {
    sharesHost.value = false;
    relaySource.value = "superadmin";
    relayCallback.value = SUPERADMIN_CALLBACK;
    await complete(await start("superadmin"));
    relaySource.value = "web";
    relayCallback.value = WEB_CALLBACK;
    await complete(await start("web"));

    expect(sourcesUsed()).toEqual(["superadmin", "web"]);
  });

  it("rejects a web callback sent to Superadmin completion", async () => {
    relayCallback.value = WEB_CALLBACK;
    const res = await complete(await start("superadmin"));

    expect(res.status).toBe(400);
    expect(sourcesUsed()).toEqual([]);
  });

  it("accepts Superadmin completion for the Superadmin callback", async () => {
    relayCallback.value = SUPERADMIN_CALLBACK;
    const res = await complete(await start("superadmin"));

    expect(res.status).toBe(200);
    expect(sourcesUsed()).toEqual(["superadmin"]);
  });

  it("rejects Superadmin completion when the relay omits the callback", async () => {
    relayCallback.value = null;
    const res = await complete(await start("superadmin"));

    expect(res.status).toBe(400);
    expect(await res.text()).toMatch(/out of date/);
    expect(sourcesUsed()).toEqual([]);
  });

  it("rejects Superadmin completion when the nonce belongs to another sign-in", async () => {
    relayCallback.value = SUPERADMIN_CALLBACK;
    const context = await start("superadmin");
    relayNonce.value = "another-sign-in-nonce";
    const res = await post("/complete", { token: "relay", relayContext: context });

    expect(res.status).toBe(400);
    expect(sourcesUsed()).toEqual([]);
  });

  it("still finishes Superadmin on separate hosts when the callback claim is missing", async () => {
    sharesHost.value = false;
    relaySource.value = "superadmin";
    relayCallback.value = null;
    const res = await complete(await start("superadmin"));

    expect(res.status).toBe(200);
    expect(sourcesUsed()).toEqual(["superadmin"]);
  });

  it("still finishes a normal employee web sign-in", async () => {
    relaySource.value = "web";
    relayCallback.value = WEB_CALLBACK;
    const res = await complete(await start("web"));

    expect(res.status).toBe(200);
    expect(sourcesUsed()).toEqual(["web"]);
  });
});
