import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isCurrentSessionExpired } from "./api";

describe("isCurrentSessionExpired", () => {
  it("signs out only on the API's expired-session reply to the stored session", () => {
    assert.equal(isCurrentSessionExpired(401, "session_expired", "t1", "t1"), true);
  });

  it("ignores other 401s, such as a wrong sign-in code", () => {
    assert.equal(isCurrentSessionExpired(401, undefined, "t1", "t1"), false);
    assert.equal(isCurrentSessionExpired(403, "session_expired", "t1", "t1"), false);
  });

  it("ignores a late reply from an older session after signing in again", () => {
    assert.equal(isCurrentSessionExpired(401, "session_expired", "old", "new"), false);
  });

  it("ignores requests sent without a session", () => {
    assert.equal(isCurrentSessionExpired(401, "session_expired", null, null), false);
  });
});
