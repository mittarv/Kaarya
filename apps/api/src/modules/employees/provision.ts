import { badRequest } from "../../lib/errors.js";
import { MEMBER_ROLE_SLUG, permissionsForMember } from "../../lib/job-role-access.js";
import { resolveIsEmployed } from "../../lib/membership-employment.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import { isEmployeeProfileComplete } from "../../lib/profile-completion.js";
import { ROLE_TEMPLATES, seedOrgRoles, type Permission } from "../../lib/permissions.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { EMPLOYEE_LOCKED_MODULE_IDS } from "../registry.js";

type Db = Prisma.TransactionClient | typeof prisma;

export type InviteDraft = {
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  employeeNumber?: string | null;
  departmentId?: string | null;
  designationId?: string | null;
  salaryGradeId?: string | null;
  employmentType?: string | null;
  employmentStatus?: string | null;
  shiftTypeId?: string | null;
  reportsToMembershipId?: string | null;
  joinedOn?: string | null;
  workLocation?: string | null;
  profile?: {
    dateOfBirth?: string | null;
    gender?: string | null;
    nationality?: string | null;
    maritalStatus?: string | null;
    personalEmail?: string | null;
    bloodGroup?: string | null;
    emergencyContactName?: string | null;
    emergencyContactPhone?: string | null;
    emergencyContactRelation?: string | null;
    addressLine1?: string | null;
    addressLine2?: string | null;
    city?: string | null;
    state?: string | null;
    postalCode?: string | null;
    country?: string | null;
  };
  tools?: Record<string, boolean>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown) =>
  typeof value === "string" ? value : value === null || value === undefined ? null : String(value);

export const parseDraft = (raw: unknown): InviteDraft => {
  if (!isRecord(raw)) return {};
  const profile = isRecord(raw.profile) ? raw.profile : {};
  const tools = isRecord(raw.tools)
    ? Object.fromEntries(Object.entries(raw.tools).map(([key, allowed]) => [key, Boolean(allowed)]))
    : undefined;
  return {
    firstName: text(raw.firstName),
    lastName: text(raw.lastName),
    phone: text(raw.phone),
    employeeNumber: text(raw.employeeNumber),
    departmentId: text(raw.departmentId),
    designationId: text(raw.designationId),
    salaryGradeId: text(raw.salaryGradeId),
    employmentType: text(raw.employmentType),
    employmentStatus: text(raw.employmentStatus),
    shiftTypeId: text(raw.shiftTypeId),
    reportsToMembershipId:
      raw.reportsToMembershipId === undefined ? undefined : text(raw.reportsToMembershipId),
    joinedOn: text(raw.joinedOn),
    workLocation: text(raw.workLocation),
    profile: {
      dateOfBirth: text(profile.dateOfBirth),
      gender: text(profile.gender),
      nationality: text(profile.nationality),
      maritalStatus: text(profile.maritalStatus),
      personalEmail: text(profile.personalEmail),
      bloodGroup: text(profile.bloodGroup),
      emergencyContactName: text(profile.emergencyContactName),
      emergencyContactPhone: text(profile.emergencyContactPhone),
      emergencyContactRelation: text(profile.emergencyContactRelation),
      addressLine1: text(profile.addressLine1),
      addressLine2: text(profile.addressLine2),
      city: text(profile.city),
      state: text(profile.state),
      postalCode: text(profile.postalCode),
      country: text(profile.country),
    },
    tools,
  };
};

const toDate = (value: string | null | undefined) =>
  value ? new Date(`${value}T00:00:00.000Z`) : null;

export const nextEmployeeNumber = async (db: Db, organizationId: string) => {
  const rows = await db.membership.findMany({
    where: { organizationId, employeeNumber: { not: null } },
    select: { employeeNumber: true },
  });
  const highest = rows.reduce((max, row) => {
    const value = Number(/^EMP-(\d+)$/.exec(row.employeeNumber || "")?.[1] || 0);
    return Math.max(max, value);
  }, 0);
  return `EMP-${String(highest + 1).padStart(4, "0")}`;
};

export const provisionMembership = async (
  db: Db,
  input: { userId: string; organizationId: string; roleSlug: string; draft?: InviteDraft | null },
) => {
  // Seeding every role on each add exceeds the interactive transaction limit
  // and rolls the new employee back. Roles are created with the entity.
  const existingRoles = await db.orgRole.count({
    where: { organizationId: input.organizationId },
  });
  if (existingRoles === 0) {
    await seedOrgRoles(db, input.organizationId);
  }
  const draft = input.draft || {};
  const existing = await db.membership.findUnique({
    where: {
      userId_organizationId: { userId: input.userId, organizationId: input.organizationId },
    },
  });

  const structure = await resolveOrgStructureIds(db, input.organizationId, {
    departmentId: draft.departmentId,
    designationId: draft.designationId,
    salaryGradeId: draft.salaryGradeId,
  });
  if (!structure.ok) {
    throw badRequest(structure.message);
  }
  const departmentId = structure.departmentId || existing?.departmentId || null;
  const designationId = structure.designationId || existing?.designationId || null;
  const salaryGradeId = structure.salaryGradeId || existing?.salaryGradeId || null;

  if (input.roleSlug !== "org_admin" && !designationId) {
    throw badRequest("Select a job role so access can be applied.");
  }

  // Org admins operate the entity; they join the employee roster only when onboarded
  // (or when promoting someone who was already employed).
  const isEmployed = resolveIsEmployed({
    roleSlug: input.roleSlug,
    existingIsEmployed: existing?.isEmployed,
    designationId,
    employeeNumber: draft.employeeNumber ?? existing?.employeeNumber,
    joinedOn: draft.joinedOn ?? existing?.joinedOn,
    employmentType: draft.employmentType ?? existing?.employmentType,
  });

  let employeeNumber = draft.employeeNumber?.trim() || existing?.employeeNumber || null;
  if (isEmployed) {
    if (employeeNumber) {
      const clash = await db.membership.findFirst({
        where: {
          organizationId: input.organizationId,
          employeeNumber,
          ...(existing ? { id: { not: existing.id } } : {}),
        },
      });
      if (clash) employeeNumber = null;
    }
    if (!employeeNumber) {
      employeeNumber = await nextEmployeeNumber(db, input.organizationId);
    }
  } else {
    employeeNumber = null;
  }

  const joinedOn = isEmployed
    ? draft.joinedOn
      ? toDate(draft.joinedOn)
      : existing?.joinedOn || new Date()
    : null;

  const membership = existing
    ? await db.membership.update({
        where: { id: existing.id },
        data: {
          roleSlug: input.roleSlug,
          isEmployed,
          employeeNumber,
          departmentId,
          designationId,
          salaryGradeId,
          employmentType: draft.employmentType ?? existing.employmentType,
          employmentStatus: draft.employmentStatus || existing.employmentStatus || "active",
          shiftTypeId:
            draft.shiftTypeId !== undefined ? draft.shiftTypeId || null : existing.shiftTypeId,
          joinedOn,
          workLocation: draft.workLocation ?? existing.workLocation,
          ...(draft.reportsToMembershipId !== undefined
            ? { reportsToMembershipId: draft.reportsToMembershipId || null }
            : {}),
        },
      })
    : await db.membership.create({
        data: {
          userId: input.userId,
          organizationId: input.organizationId,
          roleSlug: input.roleSlug,
          isEmployed,
          employeeNumber,
          departmentId,
          designationId,
          salaryGradeId,
          shiftTypeId: draft.shiftTypeId || null,
          reportsToMembershipId: draft.reportsToMembershipId || null,
          employmentType: draft.employmentType || null,
          employmentStatus: draft.employmentStatus || "active",
          joinedOn,
          workLocation: draft.workLocation || null,
        },
      });

  const profile = draft.profile || {};
  await db.employeeProfile.upsert({
    where: { membershipId: membership.id },
    create: {
      membershipId: membership.id,
      dateOfBirth: toDate(profile.dateOfBirth),
      gender: profile.gender || null,
      nationality: profile.nationality || null,
      maritalStatus: profile.maritalStatus || null,
      personalEmail: profile.personalEmail || null,
      bloodGroup: profile.bloodGroup || null,
      emergencyContactName: profile.emergencyContactName || null,
      emergencyContactPhone: profile.emergencyContactPhone || null,
      emergencyContactRelation: profile.emergencyContactRelation || null,
      addressLine1: profile.addressLine1 || null,
      addressLine2: profile.addressLine2 || null,
      city: profile.city || null,
      state: profile.state || null,
      postalCode: profile.postalCode || null,
      country: profile.country || null,
    },
    update: {
      dateOfBirth: profile.dateOfBirth === undefined ? undefined : toDate(profile.dateOfBirth),
      gender: profile.gender === undefined ? undefined : profile.gender,
      nationality: profile.nationality === undefined ? undefined : profile.nationality,
      maritalStatus: profile.maritalStatus === undefined ? undefined : profile.maritalStatus,
      personalEmail: profile.personalEmail === undefined ? undefined : profile.personalEmail,
      bloodGroup: profile.bloodGroup === undefined ? undefined : profile.bloodGroup,
      emergencyContactName:
        profile.emergencyContactName === undefined ? undefined : profile.emergencyContactName,
      emergencyContactPhone:
        profile.emergencyContactPhone === undefined ? undefined : profile.emergencyContactPhone,
      emergencyContactRelation:
        profile.emergencyContactRelation === undefined
          ? undefined
          : profile.emergencyContactRelation,
      addressLine1: profile.addressLine1 === undefined ? undefined : profile.addressLine1,
      addressLine2: profile.addressLine2 === undefined ? undefined : profile.addressLine2,
      city: profile.city === undefined ? undefined : profile.city,
      state: profile.state === undefined ? undefined : profile.state,
      postalCode: profile.postalCode === undefined ? undefined : profile.postalCode,
      country: profile.country === undefined ? undefined : profile.country,
    },
  });

  if (draft.tools && input.roleSlug !== "org_admin") {
    await Promise.all(
      Object.entries(draft.tools)
        .filter(([moduleId]) => !EMPLOYEE_LOCKED_MODULE_IDS.has(moduleId))
        .map(([moduleId, allowed]) =>
          db.membershipModule.upsert({
            where: { membershipId_moduleId: { membershipId: membership.id, moduleId } },
            create: { membershipId: membership.id, moduleId, allowed },
            update: { allowed },
          }),
        ),
    );
  }

  const profileRow = await db.employeeProfile.findUnique({
    where: { membershipId: membership.id },
  });
  const userRow = await db.user.findUnique({ where: { id: input.userId } });
  const profileComplete =
    (input.roleSlug === "org_admin" && !isEmployed) ||
    isEmployeeProfileComplete({
      phone: userRow?.phone,
      dateOfBirth: profileRow?.dateOfBirth,
      gender: profileRow?.gender,
      addressLine1: profileRow?.addressLine1,
      city: profileRow?.city,
      country: profileRow?.country,
      emergencyContactName: profileRow?.emergencyContactName,
      emergencyContactPhone: profileRow?.emergencyContactPhone,
    });
  if (membership.profileComplete !== profileComplete) {
    await db.membership.update({
      where: { id: membership.id },
      data: { profileComplete },
    });
  }

  return membership;
};

export const permissionsForRole = async (
  organizationId: string,
  membership: {
    roleSlug: string;
    designationId: string | null;
  },
): Promise<Permission[]> => permissionsForMember(organizationId, membership);

export const roleLabel = (slug: string) =>
  ROLE_TEMPLATES.find((role) => role.slug === slug)?.name ||
  (slug === MEMBER_ROLE_SLUG || slug === "user" ? "User" : slug);
