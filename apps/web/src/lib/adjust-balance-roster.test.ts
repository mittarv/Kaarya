import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isValidRosterPagination,
  loadCompleteRoster,
  type RosterPage,
} from "./adjust-balance-roster";

const makePage = (page: number, total: number, perPage = 100): RosterPage<number> => ({
  members: Array.from(
    { length: Math.max(0, Math.min(perPage, total - (page - 1) * perPage)) },
    (_, index) => (page - 1) * perPage + index,
  ),
  pagination: { page, perPage, total, totalPages: Math.max(1, Math.ceil(total / perPage)) },
});

test("loads all authorized roster pages beyond the previous 2,000 employee boundary", async () => {
  const requested: number[] = [];
  const employees = await loadCompleteRoster(async (page) => {
    requested.push(page);
    return makePage(page, 2_101);
  });
  assert.equal(employees.length, 2_101);
  assert.equal(employees[2_100], 2_100);
  assert.deepEqual(
    requested,
    Array.from({ length: 22 }, (_, index) => index + 1),
  );
});

test("supports empty, single-page, and multi-page rosters", async () => {
  assert.deepEqual(await loadCompleteRoster(async () => makePage(1, 0)), []);
  assert.equal((await loadCompleteRoster(async () => makePage(1, 3))).length, 3);
  assert.equal((await loadCompleteRoster(async (page) => makePage(page, 101))).length, 101);
});

test("rejects incomplete pages, malformed metadata, and intermediate page failure", async () => {
  await assert.rejects(
    loadCompleteRoster(async (page) =>
      page === 2
        ? makePage(2, 200).members.length
          ? { ...makePage(2, 200), members: [] }
          : makePage(2, 200)
        : makePage(page, 200),
    ),
    /incomplete/i,
  );
  assert.equal(
    isValidRosterPagination(
      { page: 1, perPage: 100, total: Number.MAX_SAFE_INTEGER + 1, totalPages: 1 },
      1,
    ),
    false,
  );
  await assert.rejects(
    loadCompleteRoster(async (page) => {
      if (page === 2) throw new Error("network failure");
      return makePage(page, 200);
    }),
    /network failure/,
  );
});

test("stops pagination when its modal context is invalidated", async () => {
  let current = true;
  const requested: number[] = [];
  const employees = await loadCompleteRoster(
    async (page) => {
      requested.push(page);
      current = false;
      return makePage(page, 201);
    },
    () => current,
  );
  assert.deepEqual(employees, []);
  assert.deepEqual(requested, [1]);
});
