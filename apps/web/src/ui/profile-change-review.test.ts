import assert from "node:assert/strict";
import test from "node:test";
import { getProfileChangeSummary, isFieldModified } from "./ProfileChangeReviewModal";

test("profile review shows a cleared field as a change", () => {
  assert.equal(
    isFieldModified("identityExpiresOn", null, { identityExpiresOn: "2026-12-31" }),
    true,
  );
  assert.equal(isFieldModified("identityExpiresOn", null, { identityExpiresOn: null }), false);
  assert.equal(
    isFieldModified("bankAccountNumber", undefined, { bankAccountNumber: "1234" }),
    false,
  );
  assert.deepEqual(
    getProfileChangeSummary(
      { identityExpiresOn: null },
      { identityExpiresOn: "2026-12-31" },
    ).tags.map((tag) => tag.label),
    ["Identity Proof"],
  );
});

test("profile review groups bank and statutory edits together", () => {
  const labels = getProfileChangeSummary({ bankName: "New Bank", uan: "123456789012" }).tags.map(
    (tag) => tag.label,
  );
  assert.deepEqual(labels, ["Bank Account", "Tax & Statutory"]);
});
