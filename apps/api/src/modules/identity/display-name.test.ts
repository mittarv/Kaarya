import { describe, expect, it } from "vitest";
import { splitDisplayName } from "./display-name.js";

describe("splitDisplayName", () => {
  it("splits a full name", () => {
    expect(splitDisplayName("Ada Lovelace", "ada@example.com")).toEqual({
      firstName: "Ada",
      lastName: "Lovelace",
    });
  });

  it("falls back to the email local part", () => {
    expect(splitDisplayName(null, "ada.lovelace@example.com")).toEqual({
      firstName: "Ada",
      lastName: "lovelace",
    });
  });
});
