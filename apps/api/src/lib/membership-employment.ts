import { DEACTIVATED_EMPLOYMENT_STATUS } from "./employee-offboard.js";
import { employeeNumberTaken, keepOldEmployeeNumber } from "./employee-number.js";
import { badRequest } from "./errors.js";
import { isEmployeeProfileComplete } from "./profile-completion.js";
import { Prisma, prisma } from "./prisma.js";
import { nextEmployeeNumber } from "../modules/employees/provision.js";

type Db = Prisma.TransactionClient | typeof prisma;

/** Memberships that count as employees on the people roster and in headcount. */
export const employedMembershipFilter = (): Prisma.MembershipWhereInput => ({
  isEmployed: true,
});

/**
 * Org admins who only operate the entity (not yet onboarded as employees)
 * stay off the people roster and out of employee headcount.
 * Prefer `employedMembershipFilter()` for roster/headcount queries.
 */
export const nonEmployeeOperatorExclusion = (): Prisma.MembershipWhereInput => ({
  NOT: {
    roleSlug: "org_admin",
    isEmployed: false,
  },
});

export const isOperatorOnlyAdmin = (membership: { roleSlug: string; isEmployed: boolean }) =>
  membership.roleSlug === "org_admin" && !membership.isEmployed;

/**
 * Shared employment resolution for provision + people edit.
 * Non-admins are employees. An org admin stays an operator until they are
 * already employed or they have a job title. Department, employee number,
 * join date, and employment type do not promote an operator on their own.
 * An ended membership stays off the employee menu.
 */
export const resolveIsEmployed = (input: {
  roleSlug: string;
  existingIsEmployed?: boolean | null;
  designationId?: string | null;
  departmentId?: string | null;
  employeeNumber?: string | null;
  joinedOn?: string | Date | null;
  employmentType?: string | null;
  employmentStatus?: string | null;
}): boolean => {
  if (input.roleSlug !== "org_admin") return true;
  if (input.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) return false;
  if (input.existingIsEmployed) return true;
  return Boolean(input.designationId);
};

/** Employee-facing Dashboard features that require an employed membership. */
export const EMPLOYEE_SELF_FEATURE_IDS = new Set([
  "my_profile",
  "my_attendance",
  "my_leave",
  "my_rewards",
  "voluntary_exit",
]);

export const filterEmployeeFacingNavigation = <
  T extends { id: string; children?: Array<{ id: string; name: string; to: string }> },
>(
  navigation: T[],
  isEmployed: boolean,
): T[] => {
  if (isEmployed) return navigation;
  return navigation.map((item) => {
    if (item.id !== "my_space" || !item.children?.length) return item;
    return {
      ...item,
      children: item.children.filter((child) => !EMPLOYEE_SELF_FEATURE_IDS.has(child.id)),
    };
  });
};

/**
 * Operator-only admins skip personal-profile completeness.
 * Once employed, they must fill the same personal fields as any employee.
 */
export const resolveMembershipProfileComplete = async (
  db: Db,
  membership: { id: string; userId: string; roleSlug: string; isEmployed: boolean },
) => {
  if (membership.roleSlug === "org_admin" && !membership.isEmployed) {
    return true;
  }
  const [profileRow, userRow] = await Promise.all([
    db.employeeProfile.findUnique({ where: { membershipId: membership.id } }),
    db.user.findUnique({ where: { id: membership.userId }, select: { phone: true } }),
  ]);
  return isEmployeeProfileComplete({
    phone: userRow?.phone,
    dateOfBirth: profileRow?.dateOfBirth,
    gender: profileRow?.gender,
    addressLine1: profileRow?.addressLine1,
    city: profileRow?.city,
    country: profileRow?.country,
    emergencyContactName: profileRow?.emergencyContactName,
    emergencyContactPhone: profileRow?.emergencyContactPhone,
  });
};

export const syncMembershipProfileComplete = async (
  db: Db,
  membership: { id: string; userId: string; roleSlug: string; isEmployed: boolean },
) => {
  const profileComplete = await resolveMembershipProfileComplete(db, membership);
  return db.membership.update({
    where: { id: membership.id },
    data: { profileComplete },
  });
};

/**
 * Flip an operator-only membership onto the employee roster.
 * Allocates an employee number and join date when missing.
 */
export const markMembershipEmployed = async (
  db: Db,
  membership: {
    id: string;
    userId: string;
    organizationId: string;
    roleSlug: string;
    isEmployed: boolean;
    employeeNumber: string | null;
    joinedOn: Date | null;
    designationId: string | null;
  },
  input?: {
    departmentId?: string | null;
    designationId?: string | null;
    salaryGradeId?: string | null;
    businessUnitId?: string | null;
    businessUnitCustom?: string | null;
    employmentType?: string | null;
    joinedOn?: Date | null;
    workLocation?: string | null;
    employeeNumber?: string | null;
    shiftTypeId?: string | null;
    reportsToMembershipId?: string | null;
  },
) => {
  const designationId =
    input?.designationId !== undefined ? input.designationId : membership.designationId;
  if (!designationId) {
    throw badRequest("Select a job title before onboarding as an employee.");
  }

  let employeeNumber = input?.employeeNumber?.trim() || membership.employeeNumber || null;
  if (
    employeeNumber &&
    (await employeeNumberTaken(db, membership.organizationId, employeeNumber, membership.id))
  ) {
    employeeNumber = null;
  }
  if (!employeeNumber) {
    employeeNumber = await nextEmployeeNumber(db, membership.organizationId);
  }
  await keepOldEmployeeNumber(db, membership, employeeNumber);

  const joinedOn = input?.joinedOn !== undefined ? input.joinedOn : membership.joinedOn;

  const updated = await db.membership.update({
    where: { id: membership.id },
    data: {
      isEmployed: true,
      employeeNumber,
      joinedOn,
      ...(input?.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
      designationId,
      ...(input?.salaryGradeId !== undefined ? { salaryGradeId: input.salaryGradeId } : {}),
      ...(input?.businessUnitId !== undefined ? { businessUnitId: input.businessUnitId } : {}),
      ...(input?.businessUnitCustom !== undefined
        ? { businessUnitCustom: input.businessUnitCustom }
        : {}),
      ...(input?.employmentType !== undefined ? { employmentType: input.employmentType } : {}),
      ...(input?.shiftTypeId !== undefined ? { shiftTypeId: input.shiftTypeId } : {}),
      ...(input?.workLocation !== undefined ? { workLocation: input.workLocation } : {}),
      ...(input?.reportsToMembershipId !== undefined
        ? { reportsToMembershipId: input.reportsToMembershipId }
        : {}),
    },
  });

  return syncMembershipProfileComplete(db, {
    id: updated.id,
    userId: membership.userId,
    roleSlug: membership.roleSlug,
    isEmployed: true,
  });
};
