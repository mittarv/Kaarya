import type { Prisma } from "../../lib/prisma.js";

/** Audience target rows carried by policies and announcements. */
export const TARGET_TYPES = ["organization", "department", "designation", "location"] as const;
export type TargetType = (typeof TARGET_TYPES)[number];

export type AudienceTarget = { targetType: string; targetValue: string };

export type ApplicabilitySubject = {
  departmentId: string | null;
  designationId: string | null;
  workLocation: string | null;
};

export const isTargetType = (value: string): value is TargetType =>
  (TARGET_TYPES as readonly string[]).includes(value);

/**
 * Pure applicability check. No targets means "whole organization"; otherwise a
 * subject matches if any target row matches its department, designation, or
 * work location. Organization-wide rows always match.
 */
export const audienceApplies = (
  targets: AudienceTarget[],
  subject: ApplicabilitySubject,
): boolean => {
  if (!targets.length) {
    return true;
  }
  return targets.some((target) => {
    switch (target.targetType) {
      case "organization":
        return true;
      case "department":
        return subject.departmentId !== null && subject.departmentId === target.targetValue;
      case "designation":
        return subject.designationId !== null && subject.designationId === target.targetValue;
      case "location":
        return subject.workLocation !== null && subject.workLocation === target.targetValue;
      default:
        return false;
    }
  });
};

/** Only employed, non-exited members are ever in scope for policies/announcements. */
export const employedMembershipFilter = (organizationId: string): Prisma.MembershipWhereInput => ({
  organizationId,
  isEmployed: true,
  employmentStatus: { not: "exited" },
});

/**
 * Membership `where` filter for the audience described by `targets`. No targets
 * (or an organization-wide row) means every employed member. Otherwise the
 * union of the targeted departments, designations, and locations.
 */
export const applicableMembershipFilter = (
  organizationId: string,
  targets: AudienceTarget[],
): Prisma.MembershipWhereInput => {
  const base = employedMembershipFilter(organizationId);
  if (!targets.length || targets.some((target) => target.targetType === "organization")) {
    return base;
  }
  const collect = (type: TargetType) =>
    targets.filter((target) => target.targetType === type).map((target) => target.targetValue);
  const departmentIds = collect("department");
  const designationIds = collect("designation");
  const locations = collect("location");
  const or: Prisma.MembershipWhereInput[] = [];
  if (departmentIds.length) {
    or.push({ departmentId: { in: departmentIds } });
  }
  if (designationIds.length) {
    or.push({ designationId: { in: designationIds } });
  }
  if (locations.length) {
    or.push({ workLocation: { in: locations } });
  }
  // A target list with only unknown types matches nobody.
  return { ...base, OR: or.length ? or : [{ id: { in: [] } }] };
};
