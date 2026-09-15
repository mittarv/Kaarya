import { randomUUID } from "node:crypto";
import { HttpError } from "../../lib/http.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  ACTIVE_EMPLOYMENT_STATUSES,
  LEAVE_MESSAGES,
  LEAVE_SOURCE_ADJUSTMENT,
  LEAVE_SOURCE_LEAVE_REQUEST,
  LEAVE_SOURCE_OPENING,
} from "./leave.constants.js";
import { addUnits, compareUnits, formatUnits, parseUnits, rangesOverlap } from "./leave-units.js";
import type { AdjustBalanceInput } from "./leave.validation.js";

type Db = Prisma.TransactionClient | typeof prisma;

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

const dateKey = (value: Date) => value.toISOString().slice(0, 10);

/** Deterministic opening-ledger source for a membership + leave type + year. */
export const openingBalanceSourceId = (
  membershipId: string,
  leaveTypeId: string,
  year: number,
) => `${membershipId}:${leaveTypeId}:${year}`;

/**
 * Post annualAllowance as an `opening` ledger row once per membership/type/year.
 * Idempotent via unique (sourceType, sourceId, entryType).
 */
export const ensureOpeningBalance = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveTypeId: string;
    annualAllowance: number;
    year?: number;
    actorUserId?: string | null;
  },
): Promise<void> => {
  if (!Number.isFinite(args.annualAllowance) || args.annualAllowance <= 0) {
    return;
  }
  const year = args.year ?? new Date().getUTCFullYear();
  const sourceId = openingBalanceSourceId(args.membershipId, args.leaveTypeId, year);

  const existing = await db.leaveBalanceLedger.findFirst({
    where: {
      sourceType: LEAVE_SOURCE_OPENING,
      sourceId,
      entryType: "opening",
    },
    select: { id: true },
  });
  if (existing) return;

  try {
    await db.leaveBalanceLedger.create({
      data: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        leaveTypeId: args.leaveTypeId,
        amount: formatUnits(parseUnits(args.annualAllowance)),
        entryType: "opening",
        sourceType: LEAVE_SOURCE_OPENING,
        sourceId,
        note: `Opening balance for ${year}`,
        effectiveFrom: toDate(`${year}-01-01`),
        effectiveTo: toDate(`${year}-12-31`),
        createdByUserId: args.actorUserId ?? null,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return;
    }
    throw error;
  }
};

/** Stub for attendance recompute after leave cancel — day engine lands in a later slice. */
export const recomputeAttendanceForLeave = async (_args: {
  organizationId: string;
  membershipId: string;
  startDate: Date;
  endDate: Date;
  leaveRequestId: string;
}): Promise<void> => {
  // no-op until attendance day engine (slice 4)
};

export const sumBalance = async (
  db: Db,
  organizationId: string,
  membershipId: string,
  leaveTypeId: string,
): Promise<string> => {
  const rows = await db.leaveBalanceLedger.findMany({
    where: { organizationId, membershipId, leaveTypeId },
    select: { amount: true },
  });
  let minor = 0;
  for (const row of rows) {
    minor += parseUnits(row.amount);
  }
  return formatUnits(minor);
};

export const assertActiveMembership = async (
  db: Db,
  organizationId: string,
  membershipId: string,
) => {
  const membership = await db.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { id: true, employmentStatus: true },
  });
  if (!membership) {
    throw new HttpError(404, LEAVE_MESSAGES.membershipRequired);
  }
  if (!ACTIVE_EMPLOYMENT_STATUSES.has(membership.employmentStatus)) {
    throw new HttpError(409, LEAVE_MESSAGES.membershipInactive);
  }
  return membership;
};

export const assertPayrollUnlocked = async (
  db: Db,
  organizationId: string,
  startDate: string,
  endDate: string,
) => {
  const locked = await db.payrollPeriodLock.findFirst({
    where: {
      organizationId,
      locked: true,
      startDate: { lte: toDate(endDate) },
      endDate: { gte: toDate(startDate) },
    },
    select: { id: true, periodName: true },
  });
  if (locked) {
    throw new HttpError(409, LEAVE_MESSAGES.payrollLocked);
  }
};

export const assertNoOverlap = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    startDate: string;
    endDate: string;
    startHalfDay?: string | null;
    endHalfDay?: string | null;
    excludeRequestId?: string;
  },
) => {
  const candidates = await db.leaveRequest.findMany({
    where: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      status: { not: "cancelled" },
      ...(args.excludeRequestId ? { id: { not: args.excludeRequestId } } : {}),
      startDate: { lte: toDate(args.endDate) },
      endDate: { gte: toDate(args.startDate) },
    },
    select: {
      id: true,
      startDate: true,
      endDate: true,
      startHalfDay: true,
      endHalfDay: true,
    },
  });

  const incoming = {
    startDate: args.startDate,
    endDate: args.endDate,
    startHalfDay: (args.startHalfDay as "am" | "pm" | null | undefined) ?? null,
    endHalfDay: (args.endHalfDay as "am" | "pm" | null | undefined) ?? null,
  };

  for (const row of candidates) {
    if (
      rangesOverlap(incoming, {
        startDate: dateKey(row.startDate),
        endDate: dateKey(row.endDate),
        startHalfDay: (row.startHalfDay as "am" | "pm" | null) ?? null,
        endHalfDay: (row.endHalfDay as "am" | "pm" | null) ?? null,
      })
    ) {
      throw new HttpError(409, LEAVE_MESSAGES.overlap);
    }
  }
};

export const createRequest = async (args: {
  organizationId: string;
  actorMembershipId: string;
  membershipId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
  dayCount: string;
  reason: string | null;
}) => {
  await assertActiveMembership(prisma, args.organizationId, args.membershipId);
  await assertPayrollUnlocked(prisma, args.organizationId, args.startDate, args.endDate);

  const leaveType = await prisma.leaveType.findFirst({
    where: { id: args.leaveTypeId, organizationId: args.organizationId },
  });
  if (!leaveType) {
    throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
  }
  if (leaveType.status !== "active") {
    throw new HttpError(409, LEAVE_MESSAGES.leaveTypeInactive);
  }
  if (
    (args.startHalfDay || args.endHalfDay) &&
    !leaveType.halfDayAllowed
  ) {
    throw new HttpError(400, LEAVE_MESSAGES.halfDayNotAllowed);
  }

  await assertNoOverlap(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    startDate: args.startDate,
    endDate: args.endDate,
    startHalfDay: args.startHalfDay,
    endHalfDay: args.endHalfDay,
  });

  await ensureOpeningBalance(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    leaveTypeId: leaveType.id,
    annualAllowance: leaveType.annualAllowance,
  });

  const balance = await sumBalance(
    prisma,
    args.organizationId,
    args.membershipId,
    args.leaveTypeId,
  );

  if (
    !leaveType.negativeBalanceAllowed &&
    compareUnits(addUnits(balance, `-${args.dayCount}`), "0.00") < 0
  ) {
    throw new HttpError(409, LEAVE_MESSAGES.insufficientBalance);
  }

  return prisma.leaveRequest.create({
    data: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      leaveTypeId: args.leaveTypeId,
      startDate: toDate(args.startDate),
      endDate: toDate(args.endDate),
      startHalfDay: args.startHalfDay,
      endHalfDay: args.endHalfDay,
      dayCount: args.dayCount,
      status: "pending",
      balanceAtSubmit: balance,
      reason: args.reason,
    },
    include: {
      leaveType: { select: { id: true, name: true, code: true } },
      membership: {
        select: {
          id: true,
          employeeNumber: true,
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });
};

export const approveRequest = async (args: {
  organizationId: string;
  requestId: string;
  approverMembershipId: string;
  decisionNote?: string | null;
}) => {
  return prisma.$transaction(async (tx) => {
    const pending = await tx.leaveRequest.findFirst({
      where: {
        id: args.requestId,
        organizationId: args.organizationId,
        status: "pending",
      },
    });
    if (!pending) {
      const existing = await tx.leaveRequest.findFirst({
        where: { id: args.requestId, organizationId: args.organizationId },
        select: { id: true, status: true },
      });
      if (!existing) throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
      throw new HttpError(409, LEAVE_MESSAGES.notPending);
    }

    await assertPayrollUnlocked(
      tx,
      args.organizationId,
      dateKey(pending.startDate),
      dateKey(pending.endDate),
    );

    const leaveType = await tx.leaveType.findFirst({
      where: { id: pending.leaveTypeId, organizationId: args.organizationId },
    });
    if (!leaveType) {
      throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
    }

    await ensureOpeningBalance(tx, {
      organizationId: args.organizationId,
      membershipId: pending.membershipId,
      leaveTypeId: leaveType.id,
      annualAllowance: leaveType.annualAllowance,
    });

    const balance = await sumBalance(
      tx,
      args.organizationId,
      pending.membershipId,
      pending.leaveTypeId,
    );
    if (
      !leaveType.negativeBalanceAllowed &&
      compareUnits(addUnits(balance, `-${pending.dayCount}`), "0.00") < 0
    ) {
      throw new HttpError(409, LEAVE_MESSAGES.insufficientBalance);
    }

    const updated = await tx.leaveRequest.updateMany({
      where: {
        id: pending.id,
        organizationId: args.organizationId,
        status: "pending",
      },
      data: {
        status: "approved",
        approvedByMembershipId: args.approverMembershipId,
        approvedAt: new Date(),
        decisionNote: args.decisionNote ?? null,
      },
    });
    if (updated.count !== 1) {
      throw new HttpError(409, LEAVE_MESSAGES.notPending);
    }

    const debitAmount = formatUnits(-parseUnits(pending.dayCount));
    try {
      await tx.leaveBalanceLedger.create({
        data: {
          organizationId: args.organizationId,
          membershipId: pending.membershipId,
          leaveTypeId: pending.leaveTypeId,
          amount: debitAmount,
          entryType: "request_debit",
          sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
          sourceId: pending.id,
          note: args.decisionNote ?? null,
        },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        throw new HttpError(409, LEAVE_MESSAGES.notPending);
      }
      throw error;
    }

    return tx.leaveRequest.findFirstOrThrow({
      where: { id: pending.id },
      include: {
        leaveType: { select: { id: true, name: true, code: true } },
        membership: {
          select: {
            id: true,
            employeeNumber: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
  });
};

export const rejectRequest = async (args: {
  organizationId: string;
  requestId: string;
  approverMembershipId: string;
  decisionNote?: string | null;
}) => {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.leaveRequest.updateMany({
      where: {
        id: args.requestId,
        organizationId: args.organizationId,
        status: "pending",
      },
      data: {
        status: "rejected",
        approvedByMembershipId: args.approverMembershipId,
        approvedAt: new Date(),
        decisionNote: args.decisionNote ?? null,
      },
    });
    if (updated.count !== 1) {
      const existing = await tx.leaveRequest.findFirst({
        where: { id: args.requestId, organizationId: args.organizationId },
        select: { id: true },
      });
      if (!existing) throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
      throw new HttpError(409, LEAVE_MESSAGES.notPending);
    }
    return tx.leaveRequest.findFirstOrThrow({
      where: { id: args.requestId },
      include: {
        leaveType: { select: { id: true, name: true, code: true } },
        membership: {
          select: {
            id: true,
            employeeNumber: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });
  });
};

export const cancelRequest = async (args: {
  organizationId: string;
  requestId: string;
  actorMembershipId: string;
  cancelReason?: string | null;
}) => {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.leaveRequest.findFirst({
      where: { id: args.requestId, organizationId: args.organizationId },
    });
    if (!existing) {
      throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
    }
    if (existing.status === "cancelled" || existing.status === "rejected") {
      throw new HttpError(409, LEAVE_MESSAGES.notCancellable);
    }

    await assertPayrollUnlocked(
      tx,
      args.organizationId,
      dateKey(existing.startDate),
      dateKey(existing.endDate),
    );

    if (existing.status === "approved") {
      await tx.leaveBalanceLedger.create({
        data: {
          organizationId: args.organizationId,
          membershipId: existing.membershipId,
          leaveTypeId: existing.leaveTypeId,
          amount: existing.dayCount,
          entryType: "request_credit",
          sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
          sourceId: existing.id,
          note: args.cancelReason ?? "Leave cancelled — balance restored",
        },
      });
    }

    const updated = await tx.leaveRequest.update({
      where: { id: existing.id },
      data: {
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledByMembershipId: args.actorMembershipId,
        cancelReason: args.cancelReason ?? null,
      },
      include: {
        leaveType: { select: { id: true, name: true, code: true } },
        membership: {
          select: {
            id: true,
            employeeNumber: true,
            user: { select: { firstName: true, lastName: true, email: true } },
          },
        },
      },
    });

    await recomputeAttendanceForLeave({
      organizationId: args.organizationId,
      membershipId: existing.membershipId,
      startDate: existing.startDate,
      endDate: existing.endDate,
      leaveRequestId: existing.id,
    });

    return updated;
  });
};

export const adjustBalance = async (args: {
  organizationId: string;
  actorUserId: string;
  input: AdjustBalanceInput;
}) => {
  await assertActiveMembership(prisma, args.organizationId, args.input.membershipId);
  const leaveType = await prisma.leaveType.findFirst({
    where: { id: args.input.leaveTypeId, organizationId: args.organizationId },
  });
  if (!leaveType) {
    throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
  }

  const amount = formatUnits(parseUnits(args.input.amount));
  const sourceId = randomUUID();

  const entry = await prisma.leaveBalanceLedger.create({
    data: {
      organizationId: args.organizationId,
      membershipId: args.input.membershipId,
      leaveTypeId: args.input.leaveTypeId,
      amount,
      entryType: "adjustment",
      sourceType: LEAVE_SOURCE_ADJUSTMENT,
      sourceId,
      note: args.input.note,
      effectiveFrom: args.input.effectiveFrom ? toDate(args.input.effectiveFrom) : null,
      effectiveTo: args.input.effectiveTo ? toDate(args.input.effectiveTo) : null,
      createdByUserId: args.actorUserId,
    },
  });

  const balance = await sumBalance(
    prisma,
    args.organizationId,
    args.input.membershipId,
    args.input.leaveTypeId,
  );

  return { entry, balance };
};

export const listBalances = async (organizationId: string, membershipId: string) => {
  const leaveTypes = await prisma.leaveType.findMany({
    where: { organizationId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      code: true,
      status: true,
      annualAllowance: true,
    },
  });
  const balances = await Promise.all(
    leaveTypes.map(async (leaveType) => {
      if (leaveType.status === "active") {
        await ensureOpeningBalance(prisma, {
          organizationId,
          membershipId,
          leaveTypeId: leaveType.id,
          annualAllowance: leaveType.annualAllowance,
        });
      }
      return {
        leaveTypeId: leaveType.id,
        leaveTypeName: leaveType.name,
        leaveTypeCode: leaveType.code,
        annualAllowance: leaveType.annualAllowance,
        balance: await sumBalance(prisma, organizationId, membershipId, leaveType.id),
        status: leaveType.status,
      };
    }),
  );
  return balances;
};

const requestInclude = {
  leaveType: { select: { id: true, name: true, code: true } },
  membership: {
    select: {
      id: true,
      employeeNumber: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
} as const;

export const getRequest = (organizationId: string, requestId: string) =>
  prisma.leaveRequest.findFirst({
    where: { id: requestId, organizationId },
    include: requestInclude,
  });

export const listRequests = (args: {
  organizationId: string;
  membershipIds?: string[];
  status?: string;
}) =>
  prisma.leaveRequest.findMany({
    where: {
      organizationId: args.organizationId,
      ...(args.membershipIds ? { membershipId: { in: args.membershipIds } } : {}),
      ...(args.status ? { status: args.status as "pending" | "approved" | "rejected" | "cancelled" } : {}),
    },
    include: requestInclude,
    orderBy: [{ createdAt: "desc" }],
    take: 200,
  });

export const listPendingApprovals = (args: {
  organizationId: string;
  membershipIds?: string[] | null;
}) =>
  prisma.leaveRequest.findMany({
    where: {
      organizationId: args.organizationId,
      status: "pending",
      ...(args.membershipIds ? { membershipId: { in: args.membershipIds } } : {}),
    },
    include: requestInclude,
    orderBy: [{ createdAt: "asc" }],
    take: 200,
  });
