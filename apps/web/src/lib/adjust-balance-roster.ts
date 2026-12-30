export type AdjustBalanceRosterMember = { membershipId: string };

/** Merge a fetched page into the current options without duplicating memberships. */
export const mergeAdjustBalanceRoster = <T extends AdjustBalanceRosterMember>(
  current: T[],
  incoming: T[],
) => {
  const rows = new Map(current.map((member) => [member.membershipId, member]));
  incoming.forEach((member) => rows.set(member.membershipId, member));
  return [...rows.values()];
};
