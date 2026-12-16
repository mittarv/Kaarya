import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeAdjustBalanceRoster } from "./adjust-balance-roster";

test("merges paginated adjustment employees without duplicating membership IDs", () => {
  assert.deepEqual(
    mergeAdjustBalanceRoster(
      [
        { membershipId: "member-1", firstName: "Ari" },
        { membershipId: "member-2", firstName: "Bea" },
      ],
      [
        { membershipId: "member-2", firstName: "Bea Updated" },
        { membershipId: "member-3", firstName: "Cy" },
      ],
    ),
    [
      { membershipId: "member-1", firstName: "Ari" },
      { membershipId: "member-2", firstName: "Bea Updated" },
      { membershipId: "member-3", firstName: "Cy" },
    ],
  );
});

test("keeps already loaded adjustment employees when the next page reflects a changed roster", () => {
  const firstPage = [{ membershipId: "member-1" }, { membershipId: "member-2" }];
  const nextPageFromUpdatedTotal = [{ membershipId: "member-3" }];
  assert.deepEqual(mergeAdjustBalanceRoster(firstPage, nextPageFromUpdatedTotal), [
    ...firstPage,
    ...nextPageFromUpdatedTotal,
  ]);
});
