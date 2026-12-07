import { describe, expect, it } from "vitest";
import { calculateAcknowledgementPercent } from "./handbook-policy.routes.js";

describe("calculateAcknowledgementPercent", () => {
  it("handles zero applicable employees without NaN or Infinity", () => {
    expect(calculateAcknowledgementPercent(0, 0)).toBe(0);
    expect(calculateAcknowledgementPercent(5, 0)).toBe(0);
  });

  it("calculates dynamic percentages for 11, 50, 100, and 1000 employees", () => {
    expect(calculateAcknowledgementPercent(1, 11)).toBe(9);
    expect(calculateAcknowledgementPercent(11, 11)).toBe(100);
    expect(calculateAcknowledgementPercent(25, 50)).toBe(50);
    expect(calculateAcknowledgementPercent(50, 50)).toBe(100);
    expect(calculateAcknowledgementPercent(1, 100)).toBe(1);
    expect(calculateAcknowledgementPercent(100, 100)).toBe(100);
    expect(calculateAcknowledgementPercent(250, 1000)).toBe(25);
    expect(calculateAcknowledgementPercent(1000, 1000)).toBe(100);
  });

  it("caps percentage at 100", () => {
    expect(calculateAcknowledgementPercent(120, 100)).toBe(100);
  });
});
