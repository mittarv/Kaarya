import type { DirectorySortField } from "./people-directory-query.js";
import { Prisma, prisma } from "./prisma.js";

export type PendingInvitePageInput = {
  organizationId: string;
  search?: string;
  departmentId?: string;
  designationId?: string;
  sortBy: DirectorySortField;
  sortOrder: "asc" | "desc";
  skip: number;
  take: number;
};

const likeTerm = (value: string) => `%${value.replace(/[\\%_]/g, "\\$&")}%`;

/**
 * Live onboarding search. Each token must match email, name, employee number,
 * department, or job title. `pendingInviteWhere` is only the Prisma helper
 * used by tests and does not join department or job title.
 */
const inviteFilters = (input: PendingInvitePageInput) => {
  const filters: Prisma.Sql[] = [
    Prisma.sql`i.organizationId = ${input.organizationId}`,
    Prisma.sql`i.acceptedAt IS NULL`,
    Prisma.sql`i.kind = 'EMPLOYEE'`,
  ];
  if (input.departmentId) {
    filters.push(
      Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.departmentId')) = ${input.departmentId}`,
    );
  }
  if (input.designationId) {
    filters.push(
      Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.designationId')) = ${input.designationId}`,
    );
  }
  const tokens = (input.search ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 6);
  for (const token of tokens) {
    const term = likeTerm(token);
    filters.push(Prisma.sql`(
      i.email LIKE ${term} ESCAPE '\\\\'
      OR JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.firstName')) LIKE ${term} ESCAPE '\\\\'
      OR JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.lastName')) LIKE ${term} ESCAPE '\\\\'
      OR JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.employeeNumber')) LIKE ${term} ESCAPE '\\\\'
      OR d.name LIKE ${term} ESCAPE '\\\\'
      OR jt.name LIKE ${term} ESCAPE '\\\\'
    )`);
  }
  return Prisma.join(filters, " AND ");
};

/** Whitelisted sort expressions. Never interpolates the request string. */
const inviteOrderSql = (sortBy: DirectorySortField, sortOrder: "asc" | "desc") => {
  const direction = Prisma.raw(sortOrder === "desc" ? "DESC" : "ASC");
  if (sortBy === "department") {
    return Prisma.sql`d.name ${direction}, i.createdAt DESC, i.id ASC`;
  }
  if (sortBy === "employeeNumber") {
    return Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.employeeNumber')) ${direction}, i.createdAt DESC, i.id ASC`;
  }
  if (sortBy === "email") {
    return Prisma.sql`i.email ${direction}, i.createdAt DESC, i.id ASC`;
  }
  if (sortBy === "phone") {
    return Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.phone')) ${direction}, i.createdAt DESC, i.id ASC`;
  }
  if (sortBy === "designation") {
    return Prisma.sql`jt.name ${direction}, i.createdAt DESC, i.id ASC`;
  }
  if (sortBy === "employmentStatus") {
    return Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.employmentStatus')) ${direction}, i.createdAt DESC, i.id ASC`;
  }
  if (sortBy === "manager") {
    // Pending invites do not store a reporting manager yet — keep a stable order.
    return Prisma.sql`i.createdAt ${direction}, i.id ASC`;
  }
  if (sortBy === "joinedOn") {
    return Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.joinedOn')) ${direction}, i.createdAt DESC, i.id ASC`;
  }
  return Prisma.sql`JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.firstName')) ${direction}, JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.lastName')) ${direction}, i.createdAt DESC, i.id ASC`;
};

/**
 * One page of pending employee invites. Search, department, job title, and
 * sort are applied in the query, then LIMIT/OFFSET — not after loading every invite.
 */
export const loadPendingInvitePage = async (input: PendingInvitePageInput) => {
  const whereSql = inviteFilters(input);
  const orderSql = inviteOrderSql(input.sortBy, input.sortOrder);
  const limit = Prisma.raw(String(input.take));
  const offset = Prisma.raw(String(input.skip));

  const [countRows, idRows] = await Promise.all([
    prisma.$queryRaw<{ total: bigint | number }[]>`
      SELECT COUNT(*) AS total
      FROM hrms_ce_invites i
      LEFT JOIN hrms_ce_departments d
        ON d.id = JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.departmentId'))
       AND d.organizationId = i.organizationId
      LEFT JOIN hrms_ce_designations jt
        ON jt.id = JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.designationId'))
       AND jt.organizationId = i.organizationId
       AND jt.deletedAt IS NULL
      WHERE ${whereSql}
    `,
    prisma.$queryRaw<{ id: string }[]>`
      SELECT i.id
      FROM hrms_ce_invites i
      LEFT JOIN hrms_ce_departments d
        ON d.id = JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.departmentId'))
       AND d.organizationId = i.organizationId
      LEFT JOIN hrms_ce_designations jt
        ON jt.id = JSON_UNQUOTE(JSON_EXTRACT(i.draft, '$.designationId'))
       AND jt.organizationId = i.organizationId
       AND jt.deletedAt IS NULL
      WHERE ${whereSql}
      ORDER BY ${orderSql}
      LIMIT ${limit} OFFSET ${offset}
    `,
  ]);

  const total = Number(countRows[0]?.total ?? 0);
  const ids = idRows.map((row) => row.id);
  if (!ids.length) {
    return { total, invites: [] };
  }

  const invites = await prisma.invite.findMany({ where: { id: { in: ids } } });
  const byId = new Map(invites.map((invite) => [invite.id, invite]));
  return {
    total,
    invites: ids.flatMap((id) => {
      const invite = byId.get(id);
      return invite ? [invite] : [];
    }),
  };
};
