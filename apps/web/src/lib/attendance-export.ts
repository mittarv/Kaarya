export const attendanceExportParams = (
  filters: { from?: string; to?: string },
  membershipId?: string,
) => {
  const params = new URLSearchParams();
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (membershipId) params.set("membershipId", membershipId);
  return params;
};

export const attendanceExportContextIsCurrent = (
  requestedContext: string,
  currentContext: string,
  enabled: boolean,
) => enabled && requestedContext === currentContext;
