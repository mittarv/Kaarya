import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { audienceApplies } from "../knowledge/applicability.js";
import {
  activePublishedAnnouncementWhere,
  promoteDueAnnouncements,
} from "../knowledge/knowledge.service.js";

const isDisallowedEmploymentType = (name?: string | null) => {
  if (!name) return true;
  const lower = name.trim().toLowerCase();
  return lower === "user" || lower === "employee";
};

const personName = (user: { firstName: string; lastName: string; email?: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || "Employee";

const utcDate = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day));

const addUtcDays = (date: Date, days: number) =>
  utcDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days);

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

const shortLabel = (date: Date) => {
  const month = date.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" }).toLowerCase();
  return `${date.getUTCDate()} ${month}`;
};

const weekOf = (today: Date) => {
  const weekday = today.getUTCDay();
  const monday = addUtcDays(today, weekday === 0 ? -6 : 1 - weekday);
  const monthStart = utcDate(monday.getUTCFullYear(), monday.getUTCMonth(), 1);
  const weekIndex = Math.ceil((monday.getUTCDate() + ((monthStart.getUTCDay() + 6) % 7)) / 7);
  const monthName = monday.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const sunday = addUtcDays(monday, 6);
  const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  return {
    title: `Week ${weekIndex} of ${monthName}`,
    range: `${shortLabel(monday)} - ${shortLabel(sunday)}`,
    days: dayNames.map((name, index) => {
      const date = addUtcDays(monday, index);
      return { name, date: isoDate(date) };
    }),
    sunday,
  };
};

const eachDate = (start: Date, end: Date) => {
  const dates: Date[] = [];
  for (let cursor = start; cursor.getTime() <= end.getTime(); cursor = addUtcDays(cursor, 1)) {
    dates.push(cursor);
  }
  return dates;
};

const MONTH_SHORT = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

const dayLabel = (month: number, day: number) => `${day} ${MONTH_SHORT[month - 1] ?? ""}`;

type DatedPerson = {
  id: string;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  month: number;
  day: number;
};

export const buildMeDashboard = async (
  organizationId: string,
  userId: string,
  options?: { anniversaryMonth?: number; permissions?: readonly string[] },
) => {
  const now = new Date();
  const [organization, viewer] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: { timezone: true },
    }),
    prisma.membership.findFirst({
      where: { organizationId, userId },
      select: {
        id: true,
        roleSlug: true,
        departmentId: true,
        designationId: true,
        workLocation: true,
        isEmployed: true,
        employmentStatus: true,
      },
    }),
  ]);
  const todayUtc = toDate(todayInTimeZone(organization?.timezone?.trim() || "Asia/Kolkata", now));
  const week = weekOf(todayUtc);
  const monthName = todayUtc.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const birthdayMonth = todayUtc.getUTCMonth() + 1;
  const anniversaryMonth =
    options?.anniversaryMonth && options.anniversaryMonth >= 1 && options.anniversaryMonth <= 12
      ? options.anniversaryMonth
      : birthdayMonth;

  await promoteDueAnnouncements(organizationId, now);

  const canReadPeople = (options?.permissions ?? []).includes("people.read");
  const leaveMembership: Prisma.MembershipWhereInput = await (async () => {
    if (!viewer) return canReadPeople ? {} : { userId };
    if (canReadPeople) {
      const scope = await resolvePermissionScope(
        organizationId,
        { roleSlug: viewer.roleSlug, designationId: viewer.designationId },
        "people.read",
      );
      const filter = await directoryScopeFilter(organizationId, scope, {
        membershipId: viewer.id,
        departmentId: viewer.departmentId,
        userId,
      });
      return filter ?? {};
    }
    return viewer.departmentId ? { departmentId: viewer.departmentId } : { userId };
  })();

  const [notifications, announcements, people, types, leaveRows, birthdayRows, anniversaryRows] =
    await Promise.all([
      prisma.appNotification.findMany({
        where: { organizationId, userId },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      prisma.announcement.findMany({
        where: activePublishedAnnouncementWhere(organizationId, now),
        include: { targets: true },
        orderBy: { publishedAt: "desc" },
        take: 20,
      }),
      prisma.membership.findMany({
        where: {
          organizationId,
          isEmployed: true,
          employmentStatus: { not: "exited" },
        },
        select: { employmentType: true },
      }),
      prisma.employeeType.findMany({
        where: {
          organizationId,
          NOT: {
            name: { in: ["User", "user", "Employee", "employee"] },
          },
        },
        orderBy: [{ isDefault: "desc" }, { name: "asc" }],
        select: { name: true },
      }),
      prisma.leaveRequest.findMany({
        where: {
          organizationId,
          status: "approved",
          startDate: { lte: week.sunday },
          endDate: { gte: todayUtc },
          membership: { organizationId, ...leaveMembership },
        },
        select: {
          startDate: true,
          endDate: true,
          membershipId: true,
          membership: {
            select: { user: { select: { firstName: true, lastName: true, avatarUrl: true } } },
          },
        },
      }),
      prisma.$queryRaw<DatedPerson[]>`
      SELECT m.id AS id, u.firstName AS firstName, u.lastName AS lastName, u.avatarUrl AS avatarUrl,
             MONTH(p.dateOfBirth) AS month, DAY(p.dateOfBirth) AS day
      FROM hrms_ce_memberships m
      INNER JOIN hrms_ce_users u ON u.id = m.userId
      INNER JOIN hrms_ce_employee_profiles p ON p.membershipId = m.id
      WHERE m.organizationId = ${organizationId}
        AND m.isEmployed = 1
        AND m.employmentStatus <> 'exited'
        AND p.dateOfBirth IS NOT NULL
        AND MONTH(p.dateOfBirth) = ${birthdayMonth}
    `,
      prisma.$queryRaw<DatedPerson[]>`
      SELECT m.id AS id, u.firstName AS firstName, u.lastName AS lastName, u.avatarUrl AS avatarUrl,
             MONTH(m.joinedOn) AS month, DAY(m.joinedOn) AS day
      FROM hrms_ce_memberships m
      INNER JOIN hrms_ce_users u ON u.id = m.userId
      WHERE m.organizationId = ${organizationId}
        AND m.isEmployed = 1
        AND m.employmentStatus <> 'exited'
        AND m.joinedOn IS NOT NULL
        AND YEAR(m.joinedOn) < ${todayUtc.getUTCFullYear()}
        AND MONTH(m.joinedOn) = ${anniversaryMonth}
    `,
    ]);

  const viewerIsActiveEmployee =
    Boolean(viewer?.isEmployed) && viewer?.employmentStatus !== "exited";
  const subject = {
    departmentId: viewer?.departmentId ?? null,
    designationId: viewer?.designationId ?? null,
    workLocation: viewer?.workLocation ?? null,
  };

  const onLeave: Array<{
    date: string;
    name: string;
    avatarUrl: string | null;
    membershipId: string;
  }> = [];
  for (const row of leaveRows) {
    const start = row.startDate < todayUtc ? todayUtc : row.startDate;
    const end = row.endDate.getTime() > week.sunday.getTime() ? week.sunday : row.endDate;
    for (const day of eachDate(start, end)) {
      onLeave.push({
        date: isoDate(day),
        name: personName(row.membership.user),
        avatarUrl: row.membership.user.avatarUrl,
        membershipId: row.membershipId,
      });
    }
  }

  const counts = new Map<string, number>();
  for (const type of types) {
    if (isDisallowedEmploymentType(type.name)) continue;
    counts.set(type.name, 0);
  }
  for (const person of people) {
    const rawKey = person.employmentType?.trim();
    if (!rawKey || isDisallowedEmploymentType(rawKey)) continue;
    counts.set(rawKey, (counts.get(rawKey) ?? 0) + 1);
  }

  return {
    myUpdates: notifications.map((row) => ({
      id: row.id,
      text: (row.body?.trim() || row.title).replace(
        /Sign in to complete your profile\.?/i,
        "Complete your profile to finish setup.",
      ),
    })),
    organizationalUpdates: viewerIsActiveEmployee
      ? announcements
          .filter((row) => audienceApplies(row.targets, subject))
          .slice(0, 8)
          .map((row) => ({ id: row.id, text: row.title }))
      : [],
    birthdaysTitle: `Birthdays - ${monthName} ${todayUtc.getUTCFullYear()}`,
    birthdays: birthdayRows
      .map((person) => {
        const day = Number(person.day);
        return {
          membershipId: person.id,
          name: personName(person),
          avatarUrl: person.avatarUrl,
          label: dayLabel(Number(person.month), day),
          day,
        };
      })
      .sort((a, b) => a.day - b.day || a.name.localeCompare(b.name))
      .map(({ membershipId, name, avatarUrl, label }) => ({
        membershipId,
        name,
        avatarUrl,
        label,
      })),
    anniversaries: anniversaryRows
      .map((person) => {
        const month = Number(person.month);
        const day = Number(person.day);
        return {
          membershipId: person.id,
          name: personName(person),
          avatarUrl: person.avatarUrl,
          label: dayLabel(month, day),
          month,
          day,
        };
      })
      .sort((a, b) => a.day - b.day || a.name.localeCompare(b.name))
      .map(({ membershipId, name, avatarUrl, label, month }) => ({
        membershipId,
        name,
        avatarUrl,
        label,
        month,
      })),
    week: {
      title: week.title,
      range: week.range,
      days: week.days,
    },
    onLeave,
    employees: {
      total: people.length,
      series: [...counts.entries()].map(([name, count]) => ({ name, count })),
    },
  };
};
