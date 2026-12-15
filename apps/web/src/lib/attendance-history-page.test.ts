import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fetchValidHistoryPage, pageForHistoryContext } from "./attendance-history-page";

describe("Attendance History refresh pagination", () => {
  it("preserves a valid later page without an extra request", async () => {
    const calls: number[] = [];
    const result = await fetchValidHistoryPage(async (page) => {
      calls.push(page);
      return { pagination: { page, totalPages: 4 } };
    }, 3);
    assert.equal(result.pagination.page, 3);
    assert.deepEqual(calls, [3]);
  });

  it("clamps a removed page to the last valid page", async () => {
    const calls: number[] = [];
    const result = await fetchValidHistoryPage(async (page) => {
      calls.push(page);
      return { pagination: { page, totalPages: 2 } };
    }, 3);
    assert.equal(result.pagination.page, 2);
    assert.deepEqual(calls, [3, 2]);
  });

  it("handles an empty result set using the API's page-one convention", async () => {
    const calls: number[] = [];
    const result = await fetchValidHistoryPage(async (page) => {
      calls.push(page);
      return { pagination: { page, totalPages: 1 } };
    }, 3);
    assert.equal(result.pagination.page, 1);
    assert.deepEqual(calls, [3, 1]);
  });

  it("resets context changes but preserves a refresh of the same context", () => {
    assert.equal(pageForHistoryContext(true, 3), 1);
    assert.equal(pageForHistoryContext(false, 3), 3);
    assert.equal(pageForHistoryContext(false, 0), 1);
  });

  it("bounds repeated clamping and falls back to page one", async () => {
    const calls: number[] = [];
    const result = await fetchValidHistoryPage(async (page) => {
      calls.push(page);
      return { pagination: { page, totalPages: Math.max(1, page - 1) } };
    }, 8);
    assert.equal(result.pagination.page, 1);
    assert.deepEqual(calls, [8, 7, 6, 5, 1]);
  });
});
