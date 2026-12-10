import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addressHasContent,
  addressesEqual,
  applyRegisteredOfficeMirrors,
  copyAddress,
  emptyAddress,
  shouldMirrorRegisteredOffice,
} from "./company-address.ts";

const hyd = {
  addressLine: "12 Banjara Hills",
  country: "IN",
  state: "TS",
  city: "HYD",
  postalCode: "500034",
};

describe("company address mirrors", () => {
  it("copies registered office into headquarters and corporate when both flags are on", () => {
    const next = applyRegisteredOfficeMirrors(
      hyd,
      {
        headquarters: emptyAddress(),
        corporate: emptyAddress(),
      },
      { headquarters: true, corporate: true },
    );

    assert.deepEqual(next.headquarters, hyd);
    assert.deepEqual(next.corporate, hyd);
    assert.notEqual(next.headquarters, hyd);
  });

  it("copies registered office into both when useForBoth is true even if sameAs flags are false", () => {
    const next = applyRegisteredOfficeMirrors(
      hyd,
      {
        headquarters: emptyAddress(),
        corporate: emptyAddress(),
      },
      { headquarters: false, corporate: false },
      true,
    );

    assert.deepEqual(next.headquarters, hyd);
    assert.deepEqual(next.corporate, hyd);
  });

  it("leaves an unmapped address unchanged", () => {
    const jersey = {
      addressLine: "1 Liberty St",
      country: "US",
      state: "NY",
      city: "Jersey",
      postalCode: "07302",
    };
    const next = applyRegisteredOfficeMirrors(
      hyd,
      {
        headquarters: jersey,
        corporate: emptyAddress(),
      },
      { headquarters: false, corporate: true },
    );

    assert.deepEqual(next.headquarters, jersey);
    assert.deepEqual(next.corporate, hyd);
  });

  it("detects an already-copied registered office", () => {
    assert.equal(shouldMirrorRegisteredOffice(hyd, copyAddress(hyd)), true);
    assert.equal(shouldMirrorRegisteredOffice(hyd, emptyAddress()), false);
    assert.equal(shouldMirrorRegisteredOffice(emptyAddress(), emptyAddress()), false);
    assert.equal(addressesEqual(hyd, { ...hyd, city: "Vizag" }), false);
    assert.equal(addressHasContent(hyd), true);
  });
});
