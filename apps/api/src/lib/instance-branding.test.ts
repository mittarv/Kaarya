import { describe, expect, it } from "vitest";
import { buildColorScheme, DEFAULT_ORG_COLORS, isColorScheme, schemeToPicked } from "./colors.js";
import { defaultInstanceColorScheme } from "./instance-branding.js";

describe("instance branding helpers", () => {
  it("builds the default ink and cream scheme", () => {
    const scheme = defaultInstanceColorScheme();
    expect(isColorScheme(scheme)).toBe(true);
    expect(schemeToPicked(scheme)).toMatchObject(DEFAULT_ORG_COLORS);
  });

  it("round-trips picked colors through buildColorScheme", () => {
    const scheme = buildColorScheme({
      primary: "#172f3d",
      secondary: "#bfd5e2",
      accent: "#172f3d",
    });
    expect(schemeToPicked(scheme)).toEqual({
      primary: "#172f3d",
      secondary: "#bfd5e2",
      accent: "#172f3d",
    });
  });
});
