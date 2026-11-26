import { describe, expect, it } from "vitest";
import { googlePictureUrl } from "./google.js";

describe("googlePictureUrl", () => {
  it("accepts bounded https Google photos", () => {
    expect(googlePictureUrl(" https://lh3.googleusercontent.com/a/photo ")).toBe(
      "https://lh3.googleusercontent.com/a/photo",
    );
  });

  it("rejects http, empty, and oversized values", () => {
    expect(googlePictureUrl("http://lh3.googleusercontent.com/a/photo")).toBeNull();
    expect(googlePictureUrl("")).toBeNull();
    expect(googlePictureUrl(null)).toBeNull();
    expect(googlePictureUrl(undefined)).toBeNull();
    expect(googlePictureUrl(`https://x/${"a".repeat(512)}`)).toBeNull();
  });
});
