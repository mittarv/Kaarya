import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { capTablePageSize, clampTablePage, sliceTablePage, tablePageCount } from "./table-page";

describe("table page size cap", () => {
  it("never allows a page larger than 10 rows", () => {
    assert.equal(capTablePageSize(1), 1);
    assert.equal(capTablePageSize(10), 10);
    assert.equal(capTablePageSize(11), 10);
    assert.equal(capTablePageSize(50), 10);
    assert.equal(capTablePageSize(0), 1);
    assert.equal(capTablePageSize(Number.NaN), 1);
  });

  it("clamps the page when the result set or page size shrinks", () => {
    assert.equal(clampTablePage(4, 11, 10), 2);
    assert.equal(clampTablePage(3, 8, 4), 2);
    assert.equal(clampTablePage(9, 0, 10), 1);
    assert.equal(clampTablePage(-2, 25, 10), 1);
  });

  it("slices only the visible page after filters would have been applied", () => {
    const items = Array.from({ length: 11 }, (_, index) => index + 1);
    assert.deepEqual(sliceTablePage(items, 1, 10), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(sliceTablePage(items, 2, 10), [11]);
    assert.deepEqual(sliceTablePage(items, 5, 50), [11]);
  });

  it("shows a short list on one page and splits 22 rows into pages of 10", () => {
    assert.equal(tablePageCount(5, 10), 1);
    assert.deepEqual(sliceTablePage([1, 2, 3, 4, 5], 1, 10), [1, 2, 3, 4, 5]);
    const items = Array.from({ length: 22 }, (_, index) => index + 1);
    assert.equal(tablePageCount(22, 10), 3);
    assert.equal(sliceTablePage(items, 1, 10).length, 10);
    assert.equal(sliceTablePage(items, 2, 10).length, 10);
    assert.deepEqual(sliceTablePage(items, 3, 10), [21, 22]);
  });
});
