import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldRedirectFirstVisitToSuperadmin } from "./first-run";

describe("shouldRedirectFirstVisitToSuperadmin", () => {
  it("sends a first visit of the site URL to Superadmin", () => {
    assert.equal(
      shouldRedirectFirstVisitToSuperadmin({
        pathname: "/",
        setupCompleted: false,
        hasSession: false,
      }),
      true,
    );
    assert.equal(
      shouldRedirectFirstVisitToSuperadmin({
        pathname: "/login/",
        setupCompleted: false,
        hasSession: false,
      }),
      true,
    );
  });

  it("leaves later visits and signed-in sessions on the organization app", () => {
    assert.equal(
      shouldRedirectFirstVisitToSuperadmin({
        pathname: "/",
        setupCompleted: true,
        hasSession: false,
      }),
      false,
    );
    assert.equal(
      shouldRedirectFirstVisitToSuperadmin({
        pathname: "/",
        setupCompleted: false,
        hasSession: true,
      }),
      false,
    );
    assert.equal(
      shouldRedirectFirstVisitToSuperadmin({
        pathname: "/invite/token",
        setupCompleted: false,
        hasSession: false,
      }),
      false,
    );
  });
});
