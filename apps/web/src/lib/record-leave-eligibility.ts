export type RecordLeaveRosterMember = {
  membershipId: string;
  canRecordLeave?: boolean;
};

export const isRecordLeaveTargetEligible = (
  membershipId: string,
  members: readonly RecordLeaveRosterMember[] | null,
  loading: boolean,
  failed: boolean,
) =>
  !loading &&
  !failed &&
  Boolean(membershipId) &&
  Boolean(members?.some((member) => member.membershipId === membershipId && member.canRecordLeave));
