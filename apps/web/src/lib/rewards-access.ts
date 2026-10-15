/** Rewards administration. Taking part (`rewards.self.participate`) is not included. */
export const REWARDS_ADMIN_PERMISSIONS = [
  "rewards.view",
  "rewards.manage",
  "rewards.announce",
] as const;

const hasAny = (permissions: readonly string[] | undefined, ids: readonly string[]) =>
  ids.some((id) => permissions?.includes(id));

export const rewardsModuleEnabled = (modules: ReadonlyArray<{ id: string }> | undefined) =>
  Boolean(modules?.some((module) => module.id === "rewards"));

/** Nominate, vote, and see history. Needs an employed membership as well. */
export const canParticipateInRewards = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, ["rewards.self.participate"]);

export const hasRewardsAdminAccess = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, REWARDS_ADMIN_PERMISSIONS);

export const canManageRewards = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, ["rewards.manage"]);

export const canAnnounceRewards = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, ["rewards.announce"]);

export const isLeadershipPicker = (permissions: readonly string[] | undefined) =>
  hasAny(permissions, ["rewards.leadership_pick"]);
