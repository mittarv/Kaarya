import { describe, expect, it } from "vitest";
import { workingDaysForMember } from "./leave.service.js";

describe("employee-specific leave workdays", () => {
  it("uses the employee shift even when the entity default differs", async () => {
    const db = {
      membership: {
        findFirst: async () => ({ shiftType: { status: "active", workingDays: [0, 1, 2, 3, 4] } }),
      },
      shiftType: {
        findFirst: async () => ({ workingDays: [1, 2, 3, 4, 5] }),
      },
    };
    expect(await workingDaysForMember(db as never, "org", "member")).toEqual([0, 1, 2, 3, 4]);
  });

  it("falls back to the entity schedule without an active assigned shift", async () => {
    const db = {
      membership: {
        findFirst: async () => ({ shiftType: { status: "inactive", workingDays: [0] } }),
      },
      shiftType: { findFirst: async () => ({ workingDays: [1, 2, 3, 4, 5] }) },
    };
    expect(await workingDaysForMember(db as never, "org", "member")).toEqual([1, 2, 3, 4, 5]);
  });
});
