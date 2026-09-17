export type NoticePolicyRule = {
  employeeTypeId: string;
  employeeTypeName?: string;
  noticeDays: number;
};

export type NoticePolicyRecord = {
  id: string;
  organizationId: string;
  defaultNoticeDays: number;
  rulesJson: NoticePolicyRule[] | null;
  status: string;
  createdAt: Date;
  updatedAt: Date;
};

export type NoticePreviewResult = {
  membershipId: string;
  employeeName: string;
  employeeNumber: string | null;
  employeeTypeId: string | null;
  employeeTypeName: string | null;
  defaultNoticeDays: number;
  applicableNoticeDays: number;
  ruleSource: "employee_type" | "default";
  earliestRelievingDate: string; // YYYY-MM-DD
  proposedLastWorkingDay: string | null;
  shortfallDays: number;
  satisfiesNoticePeriod: boolean;
};
