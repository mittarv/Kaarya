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

  it("honors x-forwarded-proto when present", () => {
    assert.equal(
      webAppRedirectUrl({
        hostHeader: "hrms.example.com",
        forwardedProto: "https, http",
        webPort: 3000,
        pathname: "/acme/overview",
        query: "?x=1",
      }),
      "https://hrms.example.com:3000/acme/overview?x=1",
    );
  });
});
