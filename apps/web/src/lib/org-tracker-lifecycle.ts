export const canRecordLeaveAction = (permissions: readonly string[], leaveEnabled: boolean) =>
  leaveEnabled && (permissions.includes("leave.edit") || permissions.includes("leave.approve"));

export const canAdjustLeaveBalance = (permissions: readonly string[], leaveEnabled: boolean) =>
  leaveEnabled && permissions.includes("leave.adjust");

export const isAuthorizedModalOpen = (open: boolean, authorized: boolean) => open && authorized;

export const shouldReportAttendanceUploadResult = (
  submittedOrganization: string,
  activeOrganization: string,
) => submittedOrganization === activeOrganization;
