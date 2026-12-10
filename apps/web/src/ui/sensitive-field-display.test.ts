import assert from "node:assert/strict";
import test from "node:test";
import {
  nextMaskedOriginal,
  sensitiveEditSurvivesHide,
  sensitiveVisibleValue,
} from "./sensitive-field-display.ts";

test("reveal shows the plaintext value", () => {
  const visible = sensitiveVisibleValue({
    masked: true,
    revealed: true,
    value: "******2688",
    maskedOriginal: "******2688",
    plainValue: "9876542688",
  });
  assert.equal(visible, "9876542688");
});

test("hide restores the original masked value", () => {
  const visible = sensitiveVisibleValue({
    masked: true,
    revealed: false,
    value: "9876542688",
    maskedOriginal: "******2688",
    plainValue: "9876542688",
  });
  assert.equal(visible, "******2688");
});

test("hide after editing still remasks instead of keeping plaintext", () => {
  const maskedOriginal = nextMaskedOriginal({
    masked: true,
    revealed: false,
    value: "9999942688",
    plainValue: "9876542688",
    current: "******2688",
  });
  assert.equal(maskedOriginal, "******2688");
  assert.equal(
    sensitiveVisibleValue({
      masked: true,
      revealed: false,
      value: "9999942688",
      maskedOriginal,
      plainValue: "9876542688",
    }),
    "******2688",
  );
});

test("hiding keeps an edit that differs from the revealed original", () => {
  assert.equal(sensitiveEditSurvivesHide("1992-04-03", "1990-01-15"), true);
  assert.equal(sensitiveEditSurvivesHide("1990-01-15", "1990-01-15"), false);
  assert.equal(sensitiveEditSurvivesHide("1992-04-03", undefined), false);
});

test("unmasked fields keep the live form value", () => {
  assert.equal(
    sensitiveVisibleValue({
      masked: false,
      revealed: false,
      value: "Quality Assurance",
      maskedOriginal: "Quality Assurance",
      plainValue: null,
    }),
    "Quality Assurance",
  );
});
