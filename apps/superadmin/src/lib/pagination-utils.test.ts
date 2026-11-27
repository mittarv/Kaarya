import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getPaginationBounds, MAX_TABLE_PAGE_SIZE, slicePage } from "./pagination-utils";

describe("pagination calculation and boundary safety", () => {
  it("handles empty items gracefully with safe defaults", () => {
    const bounds = getPaginationBounds(0, 1, 5, 5);
    assert.equal(bounds.totalCount, 0);
    assert.equal(bounds.totalPages, 1);
    assert.equal(bounds.safePage, 1);
    assert.equal(bounds.startIndex, 0);
    assert.equal(bounds.endIndex, 0);
    assert.equal(bounds.hasPrev, false);
    assert.equal(bounds.hasNext, false);
    assert.equal(bounds.showPagination, false);

    const slice = slicePage([], 1, 5, 5);
    assert.deepEqual(slice.items, []);
  });

  it("does not show pagination when item count equals or is below threshold (5)", () => {
    const items = [1, 2, 3, 4, 5];
    const bounds = getPaginationBounds(items.length, 1, 5, 5);
    assert.equal(bounds.totalPages, 1);
    assert.equal(bounds.safePage, 1);
    assert.equal(bounds.showPagination, false);

    const slice = slicePage(items, 1, 5, 5);
    assert.equal(slice.items.length, 5);
  });

  it("displays pagination when item count exceeds threshold (6 items > 5)", () => {
    const items = ["a", "b", "c", "d", "e", "f"];
    const bounds = getPaginationBounds(items.length, 1, 5, 5);
    assert.equal(bounds.totalPages, 2);
    assert.equal(bounds.safePage, 1);
    assert.equal(bounds.showPagination, true);
    assert.equal(bounds.hasPrev, false);
    assert.equal(bounds.hasNext, true);

    const page1 = slicePage(items, 1, 5, 5);
    assert.deepEqual(page1.items, ["a", "b", "c", "d", "e"]);

    const page2 = slicePage(items, 2, 5, 5);
    assert.deepEqual(page2.items, ["f"]);
    assert.equal(page2.bounds.safePage, 2);
    assert.equal(page2.bounds.hasPrev, true);
    assert.equal(page2.bounds.hasNext, false);
  });

  it("honors threshold of 6 for holiday calendar tables", () => {
    // 6 rows: exactly fits 1 page of 6, no pagination bar visible
    const sixItems = [1, 2, 3, 4, 5, 6];
    const bounds6 = getPaginationBounds(sixItems.length, 1, 6, 6);
    assert.equal(bounds6.totalPages, 1);
    assert.equal(bounds6.showPagination, false);

    // 7 rows: exceeds 6, pagination bar visible with 2 pages
    const sevenItems = [1, 2, 3, 4, 5, 6, 7];
    const bounds7 = getPaginationBounds(sevenItems.length, 1, 6, 6);
    assert.equal(bounds7.totalPages, 2);
    assert.equal(bounds7.showPagination, true);
  });

  it("clamps out-of-bounds page numbers strictly between 1 and totalPages", () => {
    const totalCount = 12; // 3 pages of 5 items
    const pageSize = 5;

    // Negative page clamped to 1
    const boundsNegative = getPaginationBounds(totalCount, -5, pageSize);
    assert.equal(boundsNegative.safePage, 1);
    assert.equal(boundsNegative.startIndex, 0);

    // Out-of-bounds high page clamped to totalPages (3)
    const boundsHigh = getPaginationBounds(totalCount, 999, pageSize);
    assert.equal(boundsHigh.safePage, 3);
    assert.equal(boundsHigh.startIndex, 10);
    assert.equal(boundsHigh.endIndex, 12);
    assert.equal(boundsHigh.hasNext, false);
    assert.equal(boundsHigh.hasPrev, true);

    // Zero or NaN clamped to 1
    const boundsZero = getPaginationBounds(totalCount, 0, pageSize);
    assert.equal(boundsZero.safePage, 1);

    const boundsNaN = getPaginationBounds(totalCount, Number.NaN, pageSize);
    assert.equal(boundsNaN.safePage, 1);
  });

  it("prevents empty slices when dataset shrinks while on higher page", () => {
    const userPage = 2; // User was on page 2
    // Item is deleted, now only 5 items remain (totalPages is now 1)
    const updatedItems = [1, 2, 3, 4, 5];

    const slice = slicePage(updatedItems, userPage, 5, 5);
    // Page clamps safely to 1, showing the remaining items instead of an empty view
    assert.equal(slice.bounds.safePage, 1);
    assert.equal(slice.items.length, 5);
    assert.equal(slice.bounds.showPagination, false);
  });

  it("caps every page at 10 rows", () => {
    const items = Array.from({ length: 25 }, (_, index) => index + 1);
    const bounds = getPaginationBounds(items.length, 1, 50);
    assert.equal(bounds.pageSize, MAX_TABLE_PAGE_SIZE);
    assert.equal(bounds.totalPages, 3);
    const slice = slicePage(items, 3, 50);
    assert.deepEqual(slice.items, [21, 22, 23, 24, 25]);
  });
});
