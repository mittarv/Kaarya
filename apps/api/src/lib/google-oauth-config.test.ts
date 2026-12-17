import { describe, expect, it } from "vitest";
import { describeOwnGoogleFailure } from "./google-oauth-config.js";

describe("describeOwnGoogleFailure", () => {
  it("stays quiet when nothing was saved", () => {
    expect(
      describeOwnGoogleFailure({
        hasEnvironmentClient: false,
        storedClientId: false,
        storedSecret: false,
        secretReadable: false,
      }),
    ).toBeNull();
  });

  it("stays quiet when the environment client is set", () => {
    expect(
      describeOwnGoogleFailure({
        hasEnvironmentClient: true,
        storedClientId: true,
        storedSecret: true,
        secretReadable: false,
      }),
    ).toBeNull();
  });

  it("stays quiet when the saved secret can be read", () => {
    expect(
      describeOwnGoogleFailure({
        hasEnvironmentClient: false,
        storedClientId: true,
        storedSecret: true,
        secretReadable: true,
      }),
    ).toBeNull();
  });

  it("explains an unreadable saved client", () => {
    expect(
      describeOwnGoogleFailure({
        hasEnvironmentClient: false,
        storedClientId: true,
        storedSecret: true,
        secretReadable: false,
      }),
    ).toBe("The Google client saved here cannot be read on this server.");
  });
});
