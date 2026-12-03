import type { ExitNoticePolicy } from "../../generated/prisma/client.js";
import type { NoticePreviewResult } from "./notice-policy.types.js";
import { readNoticePolicyRules } from "./notice-policy-rules.js";

export const serializeNoticePolicy = (policy: ExitNoticePolicy) => ({
  id: policy.id,
  organizationId: policy.organizationId,
  defaultNoticeDays: policy.defaultNoticeDays,
  rules: readNoticePolicyRules(policy.rulesJson),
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
