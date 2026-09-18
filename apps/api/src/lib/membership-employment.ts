import { badRequest } from "./errors.js";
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
 * Non-admins are employees. Org admins stay operators until already employed
 * or explicitly onboarded with a job title plus an employment field.
 */
export const resolveIsEmployed = (input: {
  roleSlug: string;
  existingIsEmployed?: boolean | null;
  designationId?: string | null;
  employeeNumber?: string | null;
  joinedOn?: string | Date | null;
  employmentType?: string | null;
}): boolean => {
  if (input.roleSlug !== "org_admin") return true;
  if (input.existingIsEmployed) return true;
  return Boolean(
    input.designationId && (input.employeeNumber || input.joinedOn || input.employmentType),
  );
};

/** Employee-facing My Space features that require an employed membership. */
export const EMPLOYEE_SELF_FEATURE_IDS = new Set(["my_profile", "voluntary_exit"]);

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
 * Flip an operator-only membership onto the employee roster.
 * Allocates an employee number and join date when missing.
 */
export const markMembershipEmployed = async (
  db: Db,
  membership: {
    id: string;
    organizationId: string;
    isEmployed: boolean;
    employeeNumber: string | null;
    joinedOn: Date | null;
    designationId: string | null;
  },
  input?: {
    departmentId?: string | null;
    designationId?: string | null;
    salaryGradeId?: string | null;
    employmentType?: string | null;
    joinedOn?: Date | null;
    workLocation?: string | null;
    employeeNumber?: string | null;
  },
) => {
  const designationId =
    input?.designationId !== undefined ? input.designationId : membership.designationId;
  if (!designationId) {
    throw badRequest("Select a job title before onboarding as an employee.");
  }

  let employeeNumber = input?.employeeNumber?.trim() || membership.employeeNumber || null;
  if (employeeNumber) {
    const clash = await db.membership.findFirst({
      where: {
        organizationId: membership.organizationId,
        employeeNumber,
        id: { not: membership.id },
      },
      select: { id: true },
    });
    if (clash) employeeNumber = null;
  }
  if (!employeeNumber) {
    employeeNumber = await nextEmployeeNumber(db, membership.organizationId);
  }

  const joinedOn =
    input?.joinedOn !== undefined ? input.joinedOn : membership.joinedOn || new Date();

  return db.membership.update({
    where: { id: membership.id },
    data: {
      isEmployed: true,
      employeeNumber,
      joinedOn,
      ...(input?.departmentId !== undefined ? { departmentId: input.departmentId } : {}),
      designationId,
      ...(input?.salaryGradeId !== undefined ? { salaryGradeId: input.salaryGradeId } : {}),
      ...(input?.employmentType !== undefined ? { employmentType: input.employmentType } : {}),
      ...(input?.workLocation !== undefined ? { workLocation: input.workLocation } : {}),
    },
  });
};
