import type { AccessScope } from "./access-catalog.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "./employee-offboard.js";
import { isOrgAdminRole, permissionsForMember } from "./job-role-access.js";
import { resolvePermissionScope } from "./people-directory-scope.js";
import { isHrAdminTitle, ROLE_TEMPLATES, type Permission } from "./permissions.js";
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

/** Why a member receives a notification. Earlier entries win when one person matches several. */
export const RECIPIENT_REASONS = [
  "employee",
  "admin",
  "approver",
  "manager",
  "department_head",
  "audience",
] as const;

export type RecipientReason = (typeof RECIPIENT_REASONS)[number];

export type NotificationRecipient = {
  membershipId: string;
  email: string | null;
  firstName: string;
  reason: RecipientReason;
  /** Requested permissions this member holds with a scope that covers the subject. */
  permissions: Permission[];
};

type SubjectForScope = {
  id: string;
  userId: string;
  departmentId: string | null;
};

type CandidateForScope = {
  id: string;
  userId: string;
  departmentId: string | null;
};

/**
 * Mirrors `memberInDirectoryScope`, but takes the subject's manager chain up front so
 * a TEAM check is a set lookup instead of a query per candidate.
 */
export const scopeCoversSubject = (
  scope: AccessScope,
  candidate: CandidateForScope,
  subject: SubjectForScope,
  subjectManagerChain: ReadonlySet<string>,
) => {
  if (scope === "ORGANIZATION" || scope === "ENTITY") return true;
  if (scope === "SELF") return candidate.userId === subject.userId;
  if (scope === "DEPARTMENT") {
    return Boolean(candidate.departmentId && candidate.departmentId === subject.departmentId);
  }
  if (scope === "TEAM") {
    return candidate.userId === subject.userId || subjectManagerChain.has(candidate.id);
  }
  return false;
};

const MAX_CHAIN_DEPTH = 64;

export const loadManagerChain = async (
  db: Db,
  organizationId: string,
  firstManagerId: string | null,
) => {
  const chain = new Set<string>();
  let current = firstManagerId;
  while (current && !chain.has(current) && chain.size < MAX_CHAIN_DEPTH) {
    chain.add(current);
    const row = await db.membership.findFirst({
      where: { id: current, organizationId },
      select: { reportsToMembershipId: true },
    });
    current = row?.reportsToMembershipId ?? null;
  }
  return chain;
};

const recipientSelect = {
  id: true,
  userId: true,
  roleSlug: true,
  designationId: true,
  departmentId: true,
  user: { select: { email: true, firstName: true } },
} as const;

type HolderRow = {
  id: string;
  userId: string;
  roleSlug: string;
  designationId: string | null;
  departmentId: string | null;
  user: { email: string; firstName: string } | null;
};

const reasonRank = (reason: RecipientReason) => RECIPIENT_REASONS.indexOf(reason);

class RecipientSet {
  private readonly rows = new Map<string, NotificationRecipient>();

  add(recipient: NotificationRecipient) {
    const existing = this.rows.get(recipient.membershipId);
    if (!existing) {
      this.rows.set(recipient.membershipId, recipient);
      return;
    }
    const permissions = [...new Set([...existing.permissions, ...recipient.permissions])];
    const reason =
      reasonRank(recipient.reason) < reasonRank(existing.reason)
        ? recipient.reason
        : existing.reason;
    this.rows.set(recipient.membershipId, { ...existing, reason, permissions });
  }

  list() {
    return [...this.rows.values()];
  }
}

const toRecipient = (
  row: { id: string; user: { email: string; firstName: string } | null },
  reason: RecipientReason,
  permissions: Permission[] = [],
): NotificationRecipient => ({
  membershipId: row.id,
  email: row.user?.email || null,
  firstName: row.user?.firstName || "there",
  reason,
  permissions,
});

/** The employee a record belongs to, when they are still on the roster. */
export const loadMemberRecipient = async (
  db: Db,
  organizationId: string,
  membershipId: string,
  reason: RecipientReason = "employee",
): Promise<NotificationRecipient | null> => {
  const row = await db.membership.findFirst({
    where: {
      id: membershipId,
      organizationId,
      employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
    },
    select: { id: true, user: { select: { email: true, firstName: true } } },
  });
  return row ? toRecipient(row, reason) : null;
};

type Grant = { permission: Permission; scope: AccessScope };
type Holder<T> = { row: HolderRow; isAdmin: boolean; grants: T[] };

/**
 * Active members who hold any of `permissions`, with the scope each one holds it at.
 * Grants come from the same `permissionsForMember` / `resolvePermissionScope` the route
 * guards use, so role grants, job titles and HR Admin titles all count. Members sharing
 * a role and job title share one lookup.
 */
const findPermissionHolders = async <T>(
  db: Db,
  organizationId: string,
  permissions: Permission[],
  resolveGrant: (
    member: Pick<HolderRow, "roleSlug" | "designationId">,
    permission: Permission,
  ) => T | Promise<T>,
): Promise<Holder<T>[]> => {
  if (!permissions.length) return [];
  const hrTemplateGrants = ROLE_TEMPLATES.find((role) => role.slug === "hr")?.permissions ?? [];
  const hrTemplateMatches = permissions.some((permission) => hrTemplateGrants.includes(permission));

  const [roles, grantRows, adminTitles] = await Promise.all([
    db.orgRole.findMany({
      where: {
        organizationId,
        OR: [{ slug: "org_admin" }, { permissions: { some: { permission: { in: permissions } } } }],
      },
      select: { slug: true },
    }),
    db.designationPermission.findMany({
      where: {
        permission: { in: permissions },
        designation: { organizationId, deletedAt: null },
      },
      select: { designationId: true },
    }),
    hrTemplateMatches
      ? db.designation.findMany({
          where: { organizationId, deletedAt: null, name: { contains: "admin" } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);

  const roleSlugs = new Set(roles.map((role) => role.slug));
  if (hrTemplateMatches) roleSlugs.add("hr");
  const designationIds = new Set(grantRows.map((row) => row.designationId));
  for (const title of adminTitles) {
    if (isHrAdminTitle(title.name)) designationIds.add(title.id);
  }

  const filters: Prisma.MembershipWhereInput[] = [];
  if (roleSlugs.size) filters.push({ roleSlug: { in: [...roleSlugs] } });
  if (designationIds.size) filters.push({ designationId: { in: [...designationIds] } });
  if (!filters.length) return [];

  const rows = await db.membership.findMany({
    where: {
      organizationId,
      employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
      OR: filters,
    },
    select: recipientSelect,
  });

  const cache = new Map<string, Promise<Omit<Holder<T>, "row">>>();
  const grantsFor = (row: HolderRow) => {
    const key = `${row.roleSlug}|${row.designationId ?? ""}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = (async () => {
        const member = { roleSlug: row.roleSlug, designationId: row.designationId };
        const held = new Set(await permissionsForMember(organizationId, member));
        const wanted = permissions.filter((permission) => held.has(permission));
        const grants = await Promise.all(
          wanted.map((permission) => resolveGrant(member, permission)),
        );
        return { isAdmin: isOrgAdminRole(row.roleSlug), grants };
      })();
      cache.set(key, pending);
    }
    return pending;
  };

  const holders = await Promise.all(rows.map(async (row) => ({ row, ...(await grantsFor(row)) })));
  return holders.filter((holder) => holder.grants.length > 0);
};

/**
 * Everyone who should hear about something an employee did: org admins, members who
 * hold one of `permissions` with a scope that covers the employee, the reporting
 * manager, and the department head. The employee themselves is excluded.
 */
export const resolveSubjectAudience = async (
  db: Db,
  args: {
    organizationId: string;
    subjectMembershipId: string;
    permissions: Permission[];
    includeManager?: boolean;
    includeDepartmentHead?: boolean;
    excludeMembershipIds?: string[];
  },
): Promise<NotificationRecipient[]> => {
  const { organizationId, permissions } = args;
  const subject = await db.membership.findFirst({
    where: { id: args.subjectMembershipId, organizationId },
    select: {
      id: true,
      userId: true,
      departmentId: true,
      reportsToMembershipId: true,
      department: { select: { headMembershipId: true } },
    },
  });
  if (!subject) return [];

  const [chain, holders] = await Promise.all([
    loadManagerChain(db, organizationId, subject.reportsToMembershipId),
    findPermissionHolders<Grant>(db, organizationId, permissions, async (member, permission) => ({
      permission,
      scope: await resolvePermissionScope(organizationId, member, permission),
    })),
  ]);

  const excluded = new Set([subject.id, ...(args.excludeMembershipIds ?? [])]);
  const recipients = new RecipientSet();

  for (const holder of holders) {
    if (excluded.has(holder.row.id)) continue;
    const covering = holder.grants
      .filter((grant) => scopeCoversSubject(grant.scope, holder.row, subject, chain))
      .map((grant) => grant.permission);
    if (!covering.length) continue;
    recipients.add(toRecipient(holder.row, holder.isAdmin ? "admin" : "approver", covering));
  }

  const extraIds: Array<{ id: string; reason: RecipientReason }> = [];
  if (args.includeManager !== false && subject.reportsToMembershipId) {
    extraIds.push({ id: subject.reportsToMembershipId, reason: "manager" });
  }
  const headId = subject.department?.headMembershipId;
  if (args.includeDepartmentHead !== false && headId) {
    extraIds.push({ id: headId, reason: "department_head" });
  }
  const wanted = extraIds.filter((row) => !excluded.has(row.id));
  if (wanted.length) {
    const rows = await db.membership.findMany({
      where: {
        organizationId,
        id: { in: wanted.map((row) => row.id) },
        employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
      },
      select: recipientSelect,
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const { id, reason } of wanted) {
      const row = byId.get(id);
      if (row) recipients.add(toRecipient(row, reason));
    }
  }

  return recipients.list();
};

/** Active members holding any of `permissions`, regardless of subject (org-wide queues). */
export const resolvePermissionHolders = async (
  db: Db,
  args: { organizationId: string; permissions: Permission[]; excludeMembershipIds?: string[] },
): Promise<NotificationRecipient[]> => {
  const holders = await findPermissionHolders(
    db,
    args.organizationId,
    args.permissions,
    (_, permission) => permission,
  );
  const excluded = new Set(args.excludeMembershipIds ?? []);
  const recipients = new RecipientSet();
  for (const holder of holders) {
    if (excluded.has(holder.row.id)) continue;
    recipients.add(toRecipient(holder.row, holder.isAdmin ? "admin" : "approver", holder.grants));
  }
  return recipients.list();
};
