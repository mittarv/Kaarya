import { describe, expect, it } from "vitest";
import { membershipEndedMessage } from "./employee-offboard.js";

describe("membershipEndedMessage", () => {
  it("names the entity and the last working day", () => {
    expect(membershipEndedMessage("Mitt Arv", new Date("2026-09-30T00:00:00.000Z"))).toMatch(
      /^Your access to Mitt Arv ended on 30 Sept? 2026\. Contact your HR team if you need your documents\.$/,
    );
  });

  it("omits the date when no last working day is recorded", () => {
    expect(membershipEndedMessage("Mitt Arv", null)).toBe(
      "Your access to Mitt Arv ended. Contact your HR team if you need your documents.",
    );
  });
});
