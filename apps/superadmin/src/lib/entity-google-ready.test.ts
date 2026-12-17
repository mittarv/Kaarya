import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { googleReadyAfterBothLoads } from "./entity-google-ready";

const organizations = { instanceGoogleConfigured: true };
const google = { configured: false, instanceGoogleConfigured: true };

describe("entity Google readiness", () => {
  it("stays on when organization settings finish after Google settings", () => {
    assert.equal(
      googleReadyAfterBothLoads(organizations, google, ["google", "organizations"]),
      true,
    );
  });

  it("stays on when Google settings finish after organization settings", () => {
    assert.equal(
      googleReadyAfterBothLoads(organizations, google, ["organizations", "google"]),
      true,
    );
  });
});
