import { describe, expect, it } from "vitest";
import { parentClocksFromSegments, segmentWorkedMinutes } from "./attendance-segments.js";

describe("segmentWorkedMinutes", () => {
  it("sums closed sessions and leaves the break out", () => {
    const minutes = segmentWorkedMinutes(
      [
        { checkIn: "2026-10-01T03:30:00.000Z", checkOut: "2026-10-01T07:30:00.000Z" },
        { checkIn: "2026-10-01T08:30:00.000Z", checkOut: "2026-10-01T12:30:00.000Z" },
      ],
      Date.parse("2026-10-01T13:00:00.000Z"),
    );
    expect(minutes).toBe(8 * 60);
  });

  it("counts an open session up to now and keeps earlier departures", () => {
    const minutes = segmentWorkedMinutes(
      [
        { checkIn: "2026-10-01T03:30:00.000Z", checkOut: "2026-10-01T07:30:00.000Z" },
        { checkIn: "2026-10-01T08:30:00.000Z", checkOut: null },
      ],
      Date.parse("2026-10-01T09:30:00.000Z"),
    );
    expect(minutes).toBe(5 * 60);
  });

  it("excludes open segments when includeOpen is false (historical incomplete records)", () => {
    const minutes = segmentWorkedMinutes(
      [
        { checkIn: "2026-10-01T03:30:00.000Z", checkOut: "2026-10-01T07:30:00.000Z" },
        { checkIn: "2026-10-01T08:30:00.000Z", checkOut: null },
      ],
      Date.parse("2026-10-03T09:30:00.000Z"),
      false,
    );
    expect(minutes).toBe(4 * 60);
  });
});

describe("parentClocksFromSegments", () => {
  it("keeps the first arrival and clears checkout only while a later session is open", () => {
    const clocks = parentClocksFromSegments([
      {
        checkIn: new Date("2026-10-01T03:30:00.000Z"),
        checkOut: new Date("2026-10-01T07:30:00.000Z"),
      },
      { checkIn: new Date("2026-10-01T08:30:00.000Z"), checkOut: null },
    ]);
    expect(clocks.checkIn?.toISOString()).toBe("2026-10-01T03:30:00.000Z");
    expect(clocks.checkOut).toBeNull();
  });

  it("uses the latest departure once every session is closed", () => {
    const clocks = parentClocksFromSegments([
      {
        checkIn: new Date("2026-10-01T03:30:00.000Z"),
        checkOut: new Date("2026-10-01T07:30:00.000Z"),
      },
      {
        checkIn: new Date("2026-10-01T08:30:00.000Z"),
        checkOut: new Date("2026-10-01T12:30:00.000Z"),
      },
    ]);
    expect(clocks.checkOut?.toISOString()).toBe("2026-10-01T12:30:00.000Z");
  });
});
