import { employeeNumberTaken, keepOldEmployeeNumber } from "../../lib/employee-number.js";
import { badRequest } from "../../lib/errors.js";
import { MEMBER_ROLE_SLUG, permissionsForMember } from "../../lib/job-role-access.js";
import { resolveIsEmployed } from "../../lib/membership-employment.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import { isEmployeeProfileComplete } from "../../lib/profile-completion.js";
import { ROLE_TEMPLATES, type Permission } from "../../lib/permissions.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { EMPLOYEE_LOCKED_MODULE_IDS } from "../registry.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const DRAFT_PROFILE_TEXT_KEYS = [
  "dateOfBirth",
  "gender",
  "nationality",
  "maritalStatus",
  "personalEmail",
  "bloodGroup",
  "preferredName",
  "alternatePhone",
  "emergencyContactName",
  "emergencyContactPhone",
  "emergencyContactRelation",
  "emergencyContactAddress",
  "addressLine1",
  "addressLine2",
  "city",
  "state",
  "postalCode",
  "country",
  "permanentAddressLine1",
  "permanentAddressLine2",
  "permanentCity",
  "permanentState",
  "permanentPostalCode",
  "permanentCountry",
  "identityDocumentType",
  "identityIssuingCountry",
  "identityExpiresOn",
  "identityVerificationStatus",
  "bankAccountHolderName",
  "bankName",
  "bankCode",
  "bankBranch",
  "bankAccountType",
  "bankVerificationStatus",
  "bankAccountNumber",
  "governmentId",
  "taxIdentifier",
  "uan",
  "pfNumber",
  "esicNumber",
] as const;

export type DraftProfileTextKey = (typeof DRAFT_PROFILE_TEXT_KEYS)[number];

const DRAFT_PROFILE_DATE_KEYS = new Set<DraftProfileTextKey>(["dateOfBirth", "identityExpiresOn"]);

export type InviteDraft = {
  firstName?: string | null;
  lastName?: string | null;
  phone?: string | null;
  employeeNumber?: string | null;
  departmentId?: string | null;
  designationId?: string | null;
  salaryGradeId?: string | null;
  businessUnitId?: string | null;
  businessUnitCustom?: string | null;
  employmentType?: string | null;
  employmentStatus?: string | null;
  shiftTypeId?: string | null;
  reportsToMembershipId?: string | null;
  joinedOn?: string | null;
  workLocation?: string | null;
  profile?: Partial<Record<DraftProfileTextKey, string | null>>;
  tools?: Record<string, boolean>;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown) =>
  typeof value === "string" ? value : value === null || value === undefined ? null : String(value);

export const parseDraft = (raw: unknown): InviteDraft => {
  if (!isRecord(raw)) return {};
  const profile = isRecord(raw.profile) ? raw.profile : {};
  const parsedProfile: Partial<Record<DraftProfileTextKey, string | null>> = {};
  for (const key of DRAFT_PROFILE_TEXT_KEYS) {
    const rawValue = profile[key] !== undefined ? profile[key] : raw[key];
    if (rawValue !== undefined) {
      parsedProfile[key] = text(rawValue);
    }
  }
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
    businessUnitId: raw.businessUnitId === undefined ? undefined : text(raw.businessUnitId),
    businessUnitCustom:
      raw.businessUnitCustom === undefined ? undefined : text(raw.businessUnitCustom),
    employmentType: text(raw.employmentType),
    employmentStatus: text(raw.employmentStatus),
    shiftTypeId: text(raw.shiftTypeId),
    reportsToMembershipId:
      raw.reportsToMembershipId === undefined ? undefined : text(raw.reportsToMembershipId),
    joinedOn: text(raw.joinedOn),
    workLocation: text(raw.workLocation),
    profile: parsedProfile,
    tools,
  };
};

const toDate = (value: string | null | undefined) => {
  if (!value) return null;
  const parsed = new Date(value.includes("T") ? value : `${value}T00:00:00.000Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const nextEmployeeNumber = async (db: Db, organizationId: string) => {
  const rows = await Promise.all([
    db.membership.findMany({
      where: { organizationId, employeeNumber: { not: null } },
      select: { employeeNumber: true },
    }),
    db.employeeNumberHistory.findMany({
      where: { organizationId },
      select: { employeeNumber: true },
    }),
  ]);
  const highest = rows.flat().reduce((max, row) => {
    const value = Number(/^EMP-(\d+)$/.exec(row.employeeNumber || "")?.[1] || 0);
    return Math.max(max, value);
  }, 0);
  return `EMP-${String(highest + 1).padStart(4, "0")}`;
};

export const provisionMembership = async (
  db: Db,
  input: { userId: string; organizationId: string; roleSlug: string; draft?: InviteDraft | null },
) => {
  // Roles are seeded when the entity is created, and again before the invite
  // transaction when none exist. Seeding inside this transaction can exceed
  // the interactive timeout and roll the new employee back.
  const draft = input.draft || {};
  const existing = await db.membership.findUnique({
    where: {
      userId_organizationId: { userId: input.userId, organizationId: input.organizationId },
    },
  });

  // The draft was checked when HR saved it. If its department or title was deactivated
  // since, the invitee must still be able to join; the profile then tags it for HR.
  const structure = await resolveOrgStructureIds(
    db,
    input.organizationId,
    {
      departmentId: draft.departmentId,
      designationId: draft.designationId,
      salaryGradeId: draft.salaryGradeId,
    },
    { departmentId: draft.departmentId, designationId: draft.designationId },
  );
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
  let employeeNumber = draft.employeeNumber?.trim() || existing?.employeeNumber || null;
  const joinedOn = draft.joinedOn ? toDate(draft.joinedOn) : (existing?.joinedOn ?? null);
  const employmentType = draft.employmentType ?? existing?.employmentType ?? null;
  const employmentStatus = draft.employmentStatus || existing?.employmentStatus || "active";
  const isEmployed = resolveIsEmployed({
    roleSlug: input.roleSlug,
    existingIsEmployed: existing?.isEmployed,
    designationId,
    departmentId,
    employeeNumber,
    joinedOn,
    employmentType,
    employmentStatus,
  });

  if (isEmployed) {
    if (
      employeeNumber &&
      (await employeeNumberTaken(db, input.organizationId, employeeNumber, existing?.id ?? null))
    ) {
      employeeNumber = null;
    }
    if (!employeeNumber) {
      employeeNumber = await nextEmployeeNumber(db, input.organizationId);
    }
  } else {
    employeeNumber = null;
  }

  const joinedOnToSave = isEmployed ? joinedOn : null;
  if (existing) await keepOldEmployeeNumber(db, existing, employeeNumber);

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
          ...(draft.businessUnitId !== undefined
            ? { businessUnitId: draft.businessUnitId || null }
            : {}),
          ...(draft.businessUnitCustom !== undefined
            ? { businessUnitCustom: draft.businessUnitCustom || null }
            : {}),
          employmentType,
          employmentStatus,
          shiftTypeId:
            draft.shiftTypeId !== undefined ? draft.shiftTypeId || null : existing.shiftTypeId,
          workLocation: draft.workLocation ?? existing.workLocation,
          joinedOn: joinedOnToSave,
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
          businessUnitId: draft.businessUnitId || null,
          businessUnitCustom: draft.businessUnitCustom || null,
          shiftTypeId: draft.shiftTypeId || null,
          reportsToMembershipId: draft.reportsToMembershipId || null,
          employmentType,
          employmentStatus,
          joinedOn: joinedOnToSave,
          workLocation: draft.workLocation || null,
        },
      });

  const profile = draft.profile || {};
  const profileCreate: Record<string, string | Date | null> = {};
  const profileUpdate: Record<string, string | Date | null> = {};
  for (const key of DRAFT_PROFILE_TEXT_KEYS) {
    const value = profile[key];
    if (DRAFT_PROFILE_DATE_KEYS.has(key)) {
      profileCreate[key] = toDate(value);
      if (value !== undefined) {
        profileUpdate[key] = toDate(value);
      }
      continue;
    }
    profileCreate[key] = value || null;
    if (value !== undefined) {
      profileUpdate[key] = value;
    }
  }
  await db.employeeProfile.upsert({
    where: { membershipId: membership.id },
    create: {
      membershipId: membership.id,
      ...(profileCreate as Prisma.EmployeeProfileUncheckedCreateWithoutMembershipInput),
    },
    update: profileUpdate as Prisma.EmployeeProfileUncheckedUpdateWithoutMembershipInput,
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
