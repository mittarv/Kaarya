import { describe, expect, it } from "vitest";
import { googlePictureUrl } from "./google.js";

describe("googlePictureUrl", () => {
  it("keeps a trimmed https photo URL", () => {
    expect(googlePictureUrl("  https://lh3.googleusercontent.com/a/photo  ")).toBe(
      "https://lh3.googleusercontent.com/a/photo",
    );
  });

  it("drops missing, non-https, and overlong URLs", () => {
    expect(googlePictureUrl(null)).toBeNull();
    expect(googlePictureUrl("")).toBeNull();
    expect(googlePictureUrl("http://lh3.googleusercontent.com/a/photo")).toBeNull();
    expect(googlePictureUrl(`https://lh3.googleusercontent.com/${"a".repeat(512)}`)).toBeNull();
  });
});
