import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { saveCreatedEntityAllowances } from "./entity-allowance-save";

describe("saveCreatedEntityAllowances", () => {
  it("retries a failed allowance save without creating a duplicate entity", async () => {
    let pendingId: string | null = null;
    let createCount = 0;
    let saveCount = 0;
    const create = async () => {
      createCount += 1;
      return "created-id";
    };
    const save = async (id: string) => {
      assert.equal(id, "created-id");
      saveCount += 1;
      if (saveCount === 1) throw new Error("Allowance save failed");
    };

    await assert.rejects(
      saveCreatedEntityAllowances(pendingId, create, (id) => (pendingId = id), save),
      /Allowance save failed/,
    );
    assert.equal(pendingId, "created-id");

    await saveCreatedEntityAllowances(pendingId, create, (id) => (pendingId = id), save);
    assert.equal(createCount, 1);
    assert.equal(saveCount, 2);
  });
});
