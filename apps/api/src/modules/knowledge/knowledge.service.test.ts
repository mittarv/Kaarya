import { describe, expect, it } from "vitest";
import {
  computeAnnouncementExpiry,
  isEmployeeVisibleVersion,
  isLivePolicy,
  isPredefinedExpiryDuration,
  nextVersionLabel,
  resolveScheduledStatus,
  scheduledDue,
} from "./knowledge.service.js";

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

describe("isLivePolicy", () => {
  it("treats legacy active and published policies as live", () => {
    expect(isLivePolicy("active")).toBe(true);
    expect(isLivePolicy("published")).toBe(true);
  });

  it("hides drafts and archived policies from employees", () => {
    expect(isLivePolicy("draft")).toBe(false);
    expect(isLivePolicy("archived")).toBe(false);
  });
});

describe("isEmployeeVisibleVersion", () => {
  it("allows published and superseded versions to employees", () => {
    expect(isEmployeeVisibleVersion("published")).toBe(true);
    expect(isEmployeeVisibleVersion("superseded")).toBe(true);
  });

  it("hides draft, scheduled, and other internal states from employees", () => {
    expect(isEmployeeVisibleVersion("draft")).toBe(false);
    expect(isEmployeeVisibleVersion("scheduled")).toBe(false);
    expect(isEmployeeVisibleVersion("archived")).toBe(false);
    expect(isEmployeeVisibleVersion("unknown")).toBe(false);
  });

  it("filters a multi-version history so employees see both v2 (published) and v1 (superseded)", () => {
    const versions = [
      { id: "v3", versionLabel: "3.0", status: "draft" },
      { id: "v2", versionLabel: "2.0", status: "published" },
      { id: "v1", versionLabel: "1.0", status: "superseded" },
    ];
    const visible = versions.filter((v) => isEmployeeVisibleVersion(v.status));
    expect(visible.map((v) => v.id)).toEqual(["v2", "v1"]);
  });
});

describe("announcement expiry duration calculation", () => {
  it("recognizes predefined durations and excludes custom or null", () => {
    expect(isPredefinedExpiryDuration("1d")).toBe(true);
    expect(isPredefinedExpiryDuration("3d")).toBe(true);
    expect(isPredefinedExpiryDuration("7d")).toBe(true);
    expect(isPredefinedExpiryDuration("15d")).toBe(true);
    expect(isPredefinedExpiryDuration("30d")).toBe(true);
    expect(isPredefinedExpiryDuration("custom")).toBe(false);
    expect(isPredefinedExpiryDuration(null)).toBe(false);
    expect(isPredefinedExpiryDuration(undefined)).toBe(false);
  });

  it("computes expiry timestamps from the actual publication timestamp", () => {
    const publishedAt = new Date("2026-12-14T10:00:00.000Z");
    expect(computeAnnouncementExpiry("1d", publishedAt).toISOString()).toBe(
      "2026-12-15T10:00:00.000Z",
    );
    expect(computeAnnouncementExpiry("3d", publishedAt).toISOString()).toBe(
      "2026-12-17T10:00:00.000Z",
    );
    expect(computeAnnouncementExpiry("7d", publishedAt).toISOString()).toBe(
      "2026-12-21T10:00:00.000Z",
    );
    expect(computeAnnouncementExpiry("15d", publishedAt).toISOString()).toBe(
      "2026-12-29T10:00:00.000Z",
    );
    expect(computeAnnouncementExpiry("30d", publishedAt).toISOString()).toBe(
      "2027-01-13T10:00:00.000Z",
    );
  });
});
