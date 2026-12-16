import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calendarDayParam } from "./dates";

describe("calendarDayParam", () => {
  it("accepts a real date from a link", () => {
    assert.equal(calendarDayParam("2026-12-14"), "2026-12-14");
    assert.equal(calendarDayParam("2028-02-29"), "2028-02-29");
  });

  it("ignores missing, malformed, or impossible dates", () => {
    assert.equal(calendarDayParam(null), null);
    assert.equal(calendarDayParam("14-12-2026"), null);
    assert.equal(calendarDayParam("2026-02-30"), null);
    assert.equal(calendarDayParam("2026-12-14T00:00"), null);
  });
});
