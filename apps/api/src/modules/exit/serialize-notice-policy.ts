import type { ExitNoticePolicy } from "../../generated/prisma/client.js";
import type { NoticePolicyRule, NoticePreviewResult } from "./notice-policy.types.js";

export const serializeNoticePolicy = (policy: ExitNoticePolicy) => ({
  id: policy.id,
  organizationId: policy.organizationId,
  defaultNoticeDays: policy.defaultNoticeDays,
  rules: (policy.rulesJson as NoticePolicyRule[] | null) ?? [],
  status: policy.status,
  createdAt: policy.createdAt.toISOString(),
  updatedAt: policy.updatedAt.toISOString(),
});

export const serializeNoticePreview = (preview: NoticePreviewResult) => ({
  membershipId: preview.membershipId,
  employeeName: preview.employeeName,
  employeeNumber: preview.employeeNumber,
  employeeTypeId: preview.employeeTypeId,
  employeeTypeName: preview.employeeTypeName,
  defaultNoticeDays: preview.defaultNoticeDays,
  applicableNoticeDays: preview.applicableNoticeDays,
  ruleSource: preview.ruleSource,
  earliestRelievingDate: preview.earliestRelievingDate,
  proposedLastWorkingDay: preview.proposedLastWorkingDay,
  shortfallDays: preview.shortfallDays,
  satisfiesNoticePeriod: preview.satisfiesNoticePeriod,
});
