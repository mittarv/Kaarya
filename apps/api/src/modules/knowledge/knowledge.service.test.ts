import { describe, expect, it } from "vitest";
import { nextVersionLabel, resolveScheduledStatus, scheduledDue } from "./knowledge.service.js";

describe("nextVersionLabel", () => {
  it("starts at 1.0 with no prior versions", () => {
    expect(nextVersionLabel([])).toBe("1.0");
  });

  it("bumps the major integer above the current max", () => {
    expect(nextVersionLabel(["1.0"])).toBe("2.0");
    expect(nextVersionLabel(["1.0", "2.0", "2.1"])).toBe("3.0");
  });

  it("ignores unparseable labels", () => {
    expect(nextVersionLabel(["draft", "1.0"])).toBe("2.0");
  });
});

describe("scheduled → published promotion", () => {
  const now = new Date("2026-09-21T12:00:00.000Z");

  it("treats a past scheduledFor as due", () => {
    expect(scheduledDue(new Date("2026-09-21T11:59:00.000Z"), now)).toBe(true);
  });

  it("treats a future scheduledFor as not due", () => {
    expect(scheduledDue(new Date("2026-09-21T12:01:00.000Z"), now)).toBe(false);
  });

  it("never promotes a null scheduledFor", () => {
    expect(scheduledDue(null, now)).toBe(false);
  });

  it("promotes only scheduled rows whose time has arrived", () => {
    expect(resolveScheduledStatus("scheduled", new Date("2026-09-20T00:00:00.000Z"), now)).toBe(
      "published",
    );
    expect(resolveScheduledStatus("scheduled", new Date("2026-09-22T00:00:00.000Z"), now)).toBe(
      "scheduled",
    );
    expect(resolveScheduledStatus("draft", new Date("2026-09-20T00:00:00.000Z"), now)).toBe(
      "draft",
    );
    expect(resolveScheduledStatus("published", null, now)).toBe("published");
  });
});
