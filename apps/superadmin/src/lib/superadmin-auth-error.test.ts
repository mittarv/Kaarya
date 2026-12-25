import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  SUPERADMIN_SETUP_FAILED_MESSAGE,
  SUPERADMIN_UNAUTHORIZED_MESSAGE,
  superadminGoogleFailureMessage,
} from "./auth.ts";

describe("superadminGoogleFailureMessage", () => {
  it("shows the authorized superadmin portal guidance for unrecognized or unauthorized accounts", () => {
    assert.equal(
      superadminGoogleFailureMessage(
        "This Google account isn't recognized for this organization. Please ask your administrator for an invite, or try with Email OTP.",
      ),
      SUPERADMIN_UNAUTHORIZED_MESSAGE,
    );
    assert.equal(
      superadminGoogleFailureMessage(
        "This Google account isn't a recognized admin for this organization.",
      ),
      SUPERADMIN_UNAUTHORIZED_MESSAGE,
    );
    assert.equal(superadminGoogleFailureMessage(""), SUPERADMIN_UNAUTHORIZED_MESSAGE);
  });

  it("does not blame the account while the install has no owner", () => {
    assert.equal(
      superadminGoogleFailureMessage(
        "This Google account isn't recognized for this organization.",
        false,
      ),
      SUPERADMIN_SETUP_FAILED_MESSAGE,
    );
  });

  it("preserves expiry and missing-token guidance clearly", () => {
    assert.equal(
      superadminGoogleFailureMessage("Relay token has expired."),
      "That Google sign-in token is no longer valid. Start again from the sign-in page — links only work once and expire quickly.",
    );
    assert.equal(
      superadminGoogleFailureMessage("Google sign-in did not return a token."),
      "No sign-in token came back from Google. Go back and try Sign in with Google again.",
    );
  });
});
