import { prisma } from "../../lib/prisma.js";
import type { NoticePolicyRule, NoticePreviewResult } from "./notice-policy.types.js";

const DEFAULT_NOTICE_DAYS = 30;

export const formatDateOnly = (date: Date): string => {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

export const addDays = (date: Date, days: number): Date => {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result;
};

export const getOrSeedNoticePolicy = async (organizationId: string) => {
  const existing = await prisma.exitNoticePolicy.findUnique({
    where: { organizationId },
  });
  if (existing) {
    return existing;
  }

  return prisma.exitNoticePolicy.create({
    data: {
      organizationId,
      defaultNoticeDays: DEFAULT_NOTICE_DAYS,
      rulesJson: [],
      status: "active",
    },
  });
};

export const updateNoticePolicy = async (
  organizationId: string,
  input: {
    defaultNoticeDays: number;
    rules: NoticePolicyRule[];
    status?: string;
  },
) => {
  return prisma.exitNoticePolicy.upsert({
    where: { organizationId },
    create: {
      organizationId,
      defaultNoticeDays: input.defaultNoticeDays,
      rulesJson: input.rules,
      status: input.status ?? "active",
    },
    update: {
      defaultNoticeDays: input.defaultNoticeDays,
      rulesJson: input.rules,
      ...(input.status ? { status: input.status } : {}),
    },
  });
};

export const computeNoticeDaysForMembership = async (
  organizationId: string,
  membershipId: string,
): Promise<{
  membership: {
    id: string;
    employeeNumber: string | null;
    employmentType: string | null;
    user: { firstName: string; lastName: string; email: string };
  };
  policy: { defaultNoticeDays: number; rulesJson: unknown };
  applicableNoticeDays: number;
  ruleSource: "employee_type" | "default";
}> => {
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: {
      id: true,
      employeeNumber: true,
      employmentType: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  });

  if (!membership) {
    throw new Error("Employee not found.");
  }

  const policy = await getOrSeedNoticePolicy(organizationId);
  const rules = (policy.rulesJson as NoticePolicyRule[] | null) ?? [];

  let applicableNoticeDays = policy.defaultNoticeDays;
  let ruleSource: "employee_type" | "default" = "default";

  if (membership.employmentType) {
    const matched = rules.find((r) => r.employeeTypeId === membership.employmentType);
    if (matched) {
      applicableNoticeDays = matched.noticeDays;
      ruleSource = "employee_type";
    }
  }

  return {
    membership,
    policy,
    applicableNoticeDays,
    ruleSource,
  };
};

export const calculateNoticePreview = async (
  organizationId: string,
  membershipId: string,
  proposedLastWorkingDay?: string | null,
  nowDate: Date = new Date(),
): Promise<NoticePreviewResult> => {
  const { membership, policy, applicableNoticeDays, ruleSource } =
    await computeNoticeDaysForMembership(organizationId, membershipId);

  const employeeName =
    [membership.user.firstName, membership.user.lastName].filter(Boolean).join(" ") ||
    membership.user.email;

  // Compute earliest relieving date (today + applicableNoticeDays)
  const earliestDate = addDays(nowDate, applicableNoticeDays);
  const earliestRelievingDateStr = formatDateOnly(earliestDate);

  let shortfallDays = 0;
  let satisfiesNoticePeriod = true;
  let proposedDateStr: string | null = null;

  if (proposedLastWorkingDay && /^\d{4}-\d{2}-\d{2}$/.test(proposedLastWorkingDay)) {
    proposedDateStr = proposedLastWorkingDay;
    const proposed = new Date(`${proposedLastWorkingDay}T00:00:00.000Z`);
    const earliest = new Date(`${earliestRelievingDateStr}T00:00:00.000Z`);

    if (proposed < earliest) {
      satisfiesNoticePeriod = false;
      const diffMs = earliest.getTime() - proposed.getTime();
      shortfallDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    }
  }

  return {
    membershipId: membership.id,
    employeeName,
    employeeNumber: membership.employeeNumber,
    employeeTypeId: membership.employmentType,
    employeeTypeName: membership.employmentType,
    defaultNoticeDays: policy.defaultNoticeDays,
    applicableNoticeDays,
    ruleSource,
    earliestRelievingDate: earliestRelievingDateStr,
    proposedLastWorkingDay: proposedDateStr,
    shortfallDays,
    satisfiesNoticePeriod,
  };
};
