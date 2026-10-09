import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { Prisma, prisma } from "../../lib/prisma.js";

const personName = (user: { firstName: string; lastName: string; email?: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email || "Employee";

const utcDate = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day));

const addUtcDays = (date: Date, days: number) =>
  utcDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + days);

const isoDate = (date: Date) => date.toISOString().slice(0, 10);

const shortLabel = (date: Date) => {
  const month = date.toLocaleDateString("en-GB", { month: "short", timeZone: "UTC" });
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
    monday,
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
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const dayLabel = (month: number, day: number) => `${day} ${MONTH_SHORT[month - 1] ?? ""}`;

type DatedPerson = {
  id: string;
  firstName: string;
  lastName: string;
  month: number;
  day: number;
};

export const buildMeDashboard = async (
  organizationId: string,
  userId: string,
  options?: { anniversaryMonth?: number; permissions?: readonly string[] },
) => {
  const today = new Date();
  const todayUtc = utcDate(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const week = weekOf(todayUtc);
  const monthName = todayUtc.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const birthdayMonth = todayUtc.getUTCMonth() + 1;
  const anniversaryMonth =
    options?.anniversaryMonth && options.anniversaryMonth >= 1 && options.anniversaryMonth <= 12
      ? options.anniversaryMonth
      : birthdayMonth;

  const viewer = await prisma.membership.findFirst({
    where: { organizationId, userId },
    select: {
      id: true,
      roleSlug: true,
      departmentId: true,
      designationId: true,
    },
  });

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

  const [leaveRows, birthdayRows, anniversaryRows] = await Promise.all([
    prisma.leaveRequest.findMany({
      where: {
        organizationId,
        status: "approved",
        startDate: { lte: week.sunday },
        endDate: { gte: week.monday },
        membership: { organizationId, ...leaveMembership },
      },
      select: {
        startDate: true,
        endDate: true,
        membership: { select: { user: { select: { firstName: true, lastName: true } } } },
      },
    }),
    prisma.$queryRaw<DatedPerson[]>`
      SELECT m.id AS id, u.firstName AS firstName, u.lastName AS lastName,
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
      SELECT m.id AS id, u.firstName AS firstName, u.lastName AS lastName,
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

  const onLeave: Array<{ date: string; name: string }> = [];
  for (const row of leaveRows) {
    const start = row.startDate.getTime() < week.monday.getTime() ? week.monday : row.startDate;
    const end = row.endDate.getTime() > week.sunday.getTime() ? week.sunday : row.endDate;
    for (const day of eachDate(start, end)) {
      onLeave.push({ date: isoDate(day), name: personName(row.membership.user) });
    }
  }

  return {
    birthdaysTitle: `Birthdays - ${monthName} ${todayUtc.getUTCFullYear()}`,
    birthdays: birthdayRows
      .map((person) => {
        const day = Number(person.day);
        return {
          membershipId: person.id,
          name: personName(person),
          label: dayLabel(Number(person.month), day),
          day,
        };
      })
      .sort((a, b) => a.day - b.day || a.name.localeCompare(b.name))
      .map(({ membershipId, name, label }) => ({ membershipId, name, label })),
    anniversaries: anniversaryRows
      .map((person) => {
        const month = Number(person.month);
        const day = Number(person.day);
        return {
          membershipId: person.id,
          name: personName(person),
          label: dayLabel(month, day),
          month,
          day,
        };
      })
      .sort((a, b) => a.day - b.day || a.name.localeCompare(b.name))
      .map(({ membershipId, name, label, month }) => ({ membershipId, name, label, month })),
    week: {
      title: week.title,
      range: week.range,
      days: week.days,
    },
    onLeave,
  };
};
