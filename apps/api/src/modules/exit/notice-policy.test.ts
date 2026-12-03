import { readNoticePolicyRules } from "./notice-policy-rules.js";
import { describe, expect, it } from "vitest";
import { parseUpdateNoticePolicy } from "./notice-policy.validation.js";
import { addDays, formatDateOnly } from "./notice-policy.service.js";

describe("Notice Policy Validation", () => {
  it("accepts valid defaultNoticeDays and rules", () => {
    const result = parseUpdateNoticePolicy({
      defaultNoticeDays: 45,
      rules: [
        { employeeTypeId: "emp_fulltime", noticeDays: 60 },
        { employeeTypeId: "emp_contract", noticeDays: 15 },
      ],
      status: "active",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.defaultNoticeDays).toBe(45);
      expect(result.data.rules).toHaveLength(2);
      expect(result.data.rules[0]?.noticeDays).toBe(60);
    }
  });

  it("rejects negative notice days", () => {
    const result = parseUpdateNoticePolicy({
      defaultNoticeDays: -5,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Default notice days must be an integer between 0 and 365");
    }
  });

  it("rejects non-integer notice days", () => {
    const result = parseUpdateNoticePolicy({
      defaultNoticeDays: 30.5,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects duplicate rules for same employee type", () => {
    const result = parseUpdateNoticePolicy({
      defaultNoticeDays: 30,
      rules: [
        { employeeTypeId: "type_1", noticeDays: 30 },
        { employeeTypeId: "type_1", noticeDays: 60 },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Duplicate rule for employee type");
    }
  });

  it("rejects rule notice days out of range", () => {
    const result = parseUpdateNoticePolicy({
      defaultNoticeDays: 30,
      rules: [{ employeeTypeId: "type_1", noticeDays: 400 }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("Rule notice days must be an integer between 0 and 365");
    }
  });
});

describe("Date utilities for notice period", () => {
  it("formats date as YYYY-MM-DD", () => {
    const d = new Date(Date.UTC(2026, 8, 16));
    expect(formatDateOnly(d)).toBe("2026-09-16");
  });

  it("adds days correctly in UTC", () => {
    const d = new Date(Date.UTC(2026, 8, 16));
    const next = addDays(d, 30);
    expect(formatDateOnly(next)).toBe("2026-10-16");
  });

  it("handles month and leap year boundaries", () => {
    const d = new Date(Date.UTC(2028, 1, 28)); // Feb 28, 2028 (leap year)
    const next = addDays(d, 1);
    expect(formatDateOnly(next)).toBe("2028-02-29");
    const nextMonth = addDays(d, 2);
    expect(formatDateOnly(nextMonth)).toBe("2028-03-01");
  });
});

describe("Stored notice period rules", () => {
  const rule = { employeeTypeId: "permanent", noticeDays: 45 };
  it("preserves employee-type overrides in arrays and JSON text", () => {
    expect(readNoticePolicyRules([rule])).toEqual([rule]);
    expect(readNoticePolicyRules(JSON.stringify([rule]))).toEqual([rule]);
  });
  it("ignores malformed rules so notice calculation can use the organization default", () => {
    for (const value of [
      null,
      "invalid JSON",
      "{}",
      {},
      { rules: [rule] },
      [null, { noticeDays: 45 }],
    ]) {
      expect(readNoticePolicyRules(value)).toEqual([]);
    }
  });
});
