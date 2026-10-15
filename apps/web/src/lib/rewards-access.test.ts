import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canAnnounceRewards,
  canManageRewards,
  canParticipateInRewards,
  hasRewardsAdminAccess,
  isLeadershipPicker,
  rewardsModuleEnabled,
} from "./rewards-access";

describe("rewards access", () => {
  it("requires the rewards module to be enabled", () => {
    assert.equal(rewardsModuleEnabled([{ id: "leave" }, { id: "rewards" }]), true);
    assert.equal(rewardsModuleEnabled([{ id: "leave" }]), false);
    assert.equal(rewardsModuleEnabled(undefined), false);
  });

  it("keeps taking part separate from administration", () => {
    const member = ["rewards.self.participate"];
    assert.equal(canParticipateInRewards(member), true);
    assert.equal(hasRewardsAdminAccess(member), false);
  });

  it("opens the admin page for any rewards admin permission", () => {
    assert.equal(hasRewardsAdminAccess(["rewards.view"]), true);
    assert.equal(hasRewardsAdminAccess(["rewards.manage"]), true);
    assert.equal(hasRewardsAdminAccess(["rewards.announce"]), true);
    assert.equal(canManageRewards(["rewards.view"]), false);
    assert.equal(canAnnounceRewards(["rewards.manage"]), false);
  });

  it("treats the leadership pick as its own grant", () => {
    assert.equal(isLeadershipPicker(["rewards.leadership_pick"]), true);
    assert.equal(hasRewardsAdminAccess(["rewards.leadership_pick"]), false);
    assert.equal(isLeadershipPicker(["rewards.announce", "rewards.manage"]), false);
  });
});
