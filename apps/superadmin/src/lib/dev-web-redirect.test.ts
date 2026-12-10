import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { webAppRedirectUrl } from "./dev-web-redirect";

describe("webAppRedirectUrl", () => {
  it("keeps the request hostname for LAN hosts instead of hardcoding localhost", () => {
    assert.equal(
      webAppRedirectUrl({
        hostHeader: "192.168.0.35:3001",
        webPort: 3000,
        pathname: "/test-01",
        query: "",
      }),
      "http://192.168.0.35:3000/test-01",
    );
  });

  it("omits the web port when redirecting through an ngrok domain", () => {
    assert.equal(
      webAppRedirectUrl({
        hostHeader: "elevate-confess-manpower.ngrok-free.dev",
        forwardedProto: "https",
        webPort: 3000,
        pathname: "/acme/overview",
        query: "?x=1",
      }),
      "https://elevate-confess-manpower.ngrok-free.dev/acme/overview?x=1",
    );
  });
});
