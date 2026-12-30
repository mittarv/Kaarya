import { writeAuditLog } from "../../lib/audit.js";
import { listScope, type EmploymentPeriod } from "../../lib/employment-history.js";
import { HttpError } from "../../lib/http.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  documentStorageKeyFor,
  type SingleDocumentUpload,
} from "../../lib/single-document-upload.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import { compOffProofObjectKey } from "../../lib/storage/document-keys.js";
import { COMP_OFF_SOURCE } from "../attendance/attendance.constants.js";
import { notifyCompOffDecision, notifyCompOffRequested } from "../notifications/events/comp-off.js";
import {
  COMP_OFF_AMOUNTS,
  COMP_OFF_EXPIRY_SOURCE,
  COMP_OFF_MESSAGES,
  type CompOffDayPortion,
} from "./comp-off.constants.js";
import { formatUnits, parseUnits } from "./leave-units.js";
import { assertActiveMembership, balanceSummary } from "./leave.service.js";
import { withRequestIndex } from "../employees/request-index.js";

type Db = Prisma.TransactionClient | typeof prisma;

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const dateKey = (value: Date) => value.toISOString().slice(0, 10);
const todayKey = () => dateKey(new Date());
const addDays = (isoDate: string, days: number) =>
  dateKey(new Date(toDate(isoDate).getTime() + days * 86_400_000));

const actorSelect = {
  select: { id: true, user: { select: { firstName: true, lastName: true, email: true } } },
} as const;

export const compOffRequestInclude = {
  leaveType: { select: { id: true, name: true, code: true } },
  membership: {
    select: {
      id: true,
      employeeNumber: true,
      user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
      department: { select: { id: true, name: true } },
      designation: { select: { name: true } },
    },
  },
  reviewedBy: actorSelect,
  credit: {
    select: { id: true, amount: true, consumedAmount: true, status: true, expiresOn: true },
  },
} as const;

/** The active leave type that comp-off days are credited to and spent from. */
export const findCompOffLeaveType = (db: Db, organizationId: string) =>
  db.leaveType.findFirst({
    where: { organizationId, compOff: true, status: "active" },
    orderBy: { createdAt: "asc" },
  });

const isUniqueViolation = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

/**
 * Expire credits whose last usable day has passed. There is no scheduler, so this
 * runs before comp-off balances are read or spent. Each credit expires once: the
 * status flip is conditional and the reversing ledger row has a unique source.
 */
export const expireCompOffCredits = async (
  db: Db,
  args: { organizationId: string; membershipId?: string },
) => {
  const due = await db.compOffCredit.findMany({
    where: {
      organizationId: args.organizationId,
      ...(args.membershipId ? { membershipId: args.membershipId } : {}),
      status: "available",
      expiresOn: { lt: toDate(todayKey()) },
    },
    select: {
      id: true,
      membershipId: true,
      leaveTypeId: true,
      amount: true,
      consumedAmount: true,
      expiresOn: true,
    },
  });
  for (const credit of due) {
    const flipped = await db.compOffCredit.updateMany({
      where: { id: credit.id, status: "available" },
      data: { status: "expired" },
    });
    if (flipped.count !== 1) continue;
    const remaining = parseUnits(credit.amount) - parseUnits(credit.consumedAmount);
    if (remaining <= 0) continue;
    try {
      await db.leaveBalanceLedger.create({
        data: {
          organizationId: args.organizationId,
          membershipId: credit.membershipId,
          leaveTypeId: credit.leaveTypeId,
          amount: formatUnits(-remaining),
          entryType: "comp_off",
          sourceType: COMP_OFF_EXPIRY_SOURCE,
          sourceId: credit.id,
          note: `Comp off expired on ${dateKey(credit.expiresOn!)}`,
          effectiveFrom: credit.expiresOn,
        },
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
};

/**
 * Spend comp-off credits for an approved leave, soonest-expiring first, and record
 * which credits paid for it. The ledger debit already enforced the balance; days
 * HR added by hand have no credit behind them, so a shortfall here is not an error.
 */
export const consumeCompOffCredits = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveTypeId: string;
    leaveRequestId: string;
    dayCount: string;
    creditIds?: string[];
  },
) => {
  const credits = await db.compOffCredit.findMany({
    where: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      leaveTypeId: args.leaveTypeId,
      status: "available",
      ...(args.creditIds?.length ? { id: { in: args.creditIds } } : {}),
      OR: [{ expiresOn: null }, { expiresOn: { gte: toDate(todayKey()) } }],
    },
    orderBy: [{ expiresOn: "asc" }, { sourceWorkDate: "asc" }],
  });
  let remaining = parseUnits(args.dayCount);
  for (const credit of credits) {
    if (remaining <= 0) break;
    const open = parseUnits(credit.amount) - parseUnits(credit.consumedAmount);
    if (open <= 0) continue;
    const take = Math.min(open, remaining);
    const consumed = parseUnits(credit.consumedAmount) + take;
    await db.compOffCredit.update({
      where: { id: credit.id },
      data: {
        consumedAmount: formatUnits(consumed),
        status: consumed >= parseUnits(credit.amount) ? "consumed" : "available",
      },
    });
    await db.compOffUsage.create({
      data: {
        organizationId: args.organizationId,
        compOffCreditId: credit.id,
        leaveRequestId: args.leaveRequestId,
        amount: formatUnits(take),
      },
    });
    remaining -= take;
  }
};

/**
 * Hands the credits behind a leave to the part of it that stays approved, soonest-expiring
 * first, so the days given back afterwards are the ones that can be used the longest.
 */
export const handOverCompOffCredits = async (
  db: Db,
  args: {
    organizationId: string;
    fromLeaveRequestId: string;
    toLeaveRequestId: string;
    dayCount: string;
  },
) => {
  const { organizationId } = args;
  const usages = await db.compOffUsage.findMany({
    where: { organizationId, leaveRequestId: args.fromLeaveRequestId },
    include: { credit: { select: { expiresOn: true } } },
  });
  const expiry = (usage: (typeof usages)[number]) =>
    usage.credit.expiresOn?.getTime() ?? Number.MAX_SAFE_INTEGER;
  let remaining = parseUnits(args.dayCount);
  for (const usage of usages.toSorted((a, b) => expiry(a) - expiry(b))) {
    if (remaining <= 0) break;
    const held = parseUnits(usage.amount);
    const take = Math.min(held, remaining);
    remaining -= take;
    if (take === held) {
      await db.compOffUsage.update({
        where: { id: usage.id },
        data: { leaveRequestId: args.toLeaveRequestId },
      });
      continue;
    }
    await db.compOffUsage.update({
      where: { id: usage.id },
      data: { amount: formatUnits(held - take) },
    });
    await db.compOffUsage.create({
      data: {
        organizationId,
        compOffCreditId: usage.compOffCreditId,
        leaveRequestId: args.toLeaveRequestId,
        amount: formatUnits(take),
      },
    });
  }
};

/**
 * Give back the credits a cancelled leave used. Days returned to a credit that has
 * since passed its expiry are expired straight away, with a matching ledger row, so
 * the balance never shows days that can no longer be taken.
 */
export const restoreCompOffCredits = async (
  db: Db,
  args: { organizationId: string; leaveRequestId: string },
) => {
  const usages = await db.compOffUsage.findMany({
    where: { organizationId: args.organizationId, leaveRequestId: args.leaveRequestId },
    include: { credit: true },
  });
  const today = toDate(todayKey());
  for (const usage of usages) {
    const credit = usage.credit;
    const restored = parseUnits(usage.amount);
    const consumed = Math.max(0, parseUnits(credit.consumedAmount) - restored);
    const lapsed = credit.status === "expired" || (credit.expiresOn && credit.expiresOn < today);
    await db.compOffCredit.update({
      where: { id: credit.id },
      data: {
        consumedAmount: formatUnits(consumed),
        status: lapsed ? "expired" : "available",
      },
    });
    if (lapsed && restored > 0) {
      await db.leaveBalanceLedger.create({
        data: {
          organizationId: args.organizationId,
          membershipId: credit.membershipId,
          leaveTypeId: credit.leaveTypeId,
          amount: formatUnits(-restored),
          entryType: "comp_off",
          sourceType: COMP_OFF_EXPIRY_SOURCE,
          sourceId: `${credit.id}:${args.leaveRequestId}`,
          note: "Comp off returned by a cancelled leave had already expired",
          effectiveFrom: credit.expiresOn ?? today,
        },
      });
    }
  }
  await db.compOffUsage.deleteMany({
    where: { organizationId: args.organizationId, leaveRequestId: args.leaveRequestId },
  });
};

const liveKeyFor = (workDate: string) => workDate;
const voidKeyFor = (requestId: string) => `void:${requestId}`;

export const createCompOffRequest = withRequestIndex(
  "comp_off",
  async (args: {
    organizationId: string;
    membershipId: string;
    actorUserId: string;
    actorName: string | null;
    workDate: string;
    dayPortion: CompOffDayPortion;
    reason: string;
    autoApproveSelf?: boolean;
  }) => {
    await assertActiveMembership(prisma, args.organizationId, args.membershipId);
    const leaveType = await findCompOffLeaveType(prisma, args.organizationId);
    if (!leaveType) throw new HttpError(409, COMP_OFF_MESSAGES.notConfigured);

    const today = todayKey();
    if (args.workDate > today) throw new HttpError(400, COMP_OFF_MESSAGES.futureDate);
    if (addDays(args.workDate, leaveType.compOffValidityDays) < today) {
      throw new HttpError(400, COMP_OFF_MESSAGES.tooOld(leaveType.compOffValidityDays));
    }

    const workDate = toDate(args.workDate);
    const leaveOnDay = await prisma.leaveRequest.findFirst({
      where: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        status: { in: ["pending", "approved"] },
        startDate: { lte: workDate },
        endDate: { gte: workDate },
      },
      select: { id: true },
    });
    if (leaveOnDay) throw new HttpError(409, COMP_OFF_MESSAGES.leaveOnDay);

    const creditOnDay = await prisma.compOffCredit.findFirst({
      where: { membershipId: args.membershipId, sourceWorkDate: workDate },
      select: { id: true },
    });
    if (creditOnDay) throw new HttpError(409, COMP_OFF_MESSAGES.duplicate);

    const liveRequest = await prisma.compOffRequest.findFirst({
      where: { membershipId: args.membershipId, liveKey: liveKeyFor(args.workDate) },
      select: { id: true },
    });
    if (liveRequest) throw new HttpError(409, COMP_OFF_MESSAGES.duplicate);

    const amount = COMP_OFF_AMOUNTS[args.dayPortion];
    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        const row = await tx.compOffRequest.create({
          data: {
            organizationId: args.organizationId,
            membershipId: args.membershipId,
            leaveTypeId: leaveType.id,
            workDate,
            dayPortion: args.dayPortion,
            amount,
            reason: args.reason,
            liveKey: liveKeyFor(args.workDate),
          },
          include: compOffRequestInclude,
        });
        await writeAuditLog(tx, {
          organizationId: args.organizationId,
          actorUserId: args.actorUserId,
          actorName: args.actorName,
          action: "CREATE",
          entityType: "comp_off_request",
          entityId: row.id,
          feature: "leave",
          description: `Requested ${amount} comp-off day(s) for ${args.workDate}.`,
          metadata: { workDate: args.workDate, dayPortion: args.dayPortion },
        });
        return row;
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new HttpError(409, COMP_OFF_MESSAGES.duplicate);
      throw error;
    }

    if (args.autoApproveSelf) {
      return approveCompOffRequest({
        organizationId: args.organizationId,
        requestId: created.id,
        reviewerMembershipId: args.membershipId,
        reviewerUserId: args.actorUserId,
        reviewerName: args.actorName,
        decisionNote: "Auto-approved",
        allowSelfApproval: true,
      });
    }

    await notifyCompOffRequested(created);
    return created;
  },
);

const loadForDecision = async (db: Db, organizationId: string, requestId: string) => {
  const row = await db.compOffRequest.findFirst({
    where: { id: requestId, organizationId },
  });
  if (!row) throw new HttpError(404, COMP_OFF_MESSAGES.notFound);
  if (row.status !== "pending") throw new HttpError(409, COMP_OFF_MESSAGES.notPending);
  return row;
};

const assertNotOwnRequest = (
  row: { membershipId: string },
  reviewerMembershipId: string | null,
) => {
  if (reviewerMembershipId && reviewerMembershipId === row.membershipId) {
    throw new HttpError(403, COMP_OFF_MESSAGES.selfReview);
  }
};

export const approveCompOffRequest = withRequestIndex(
  "comp_off",
  async (args: {
    organizationId: string;
    requestId: string;
    reviewerMembershipId: string | null;
    reviewerUserId: string;
    reviewerName: string | null;
    decisionNote?: string | null;
    allowSelfApproval?: boolean;
  }) => {
    const approved = await prisma
      .$transaction(async (tx) => {
        const pending = await loadForDecision(tx, args.organizationId, args.requestId);
        if (!args.allowSelfApproval) {
          assertNotOwnRequest(pending, args.reviewerMembershipId);
        }

        const leaveType = await tx.leaveType.findFirst({
          where: { id: pending.leaveTypeId, organizationId: args.organizationId },
        });
        if (!leaveType) throw new HttpError(404, COMP_OFF_MESSAGES.notConfigured);

        const workDate = dateKey(pending.workDate);
        const expiresOn = addDays(workDate, leaveType.compOffValidityDays);
        if (expiresOn < todayKey()) {
          throw new HttpError(409, COMP_OFF_MESSAGES.expiredBeforeApproval(expiresOn));
        }

        const credit = await tx.compOffCredit.create({
          data: {
            organizationId: args.organizationId,
            membershipId: pending.membershipId,
            leaveTypeId: pending.leaveTypeId,
            sourceWorkDate: pending.workDate,
            sourceNote: pending.reason,
            amount: pending.amount,
            expiresOn: toDate(expiresOn),
            creditedById: args.reviewerMembershipId,
          },
        });
        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: args.organizationId,
            membershipId: pending.membershipId,
            leaveTypeId: pending.leaveTypeId,
            amount: pending.amount,
            entryType: "comp_off",
            sourceType: COMP_OFF_SOURCE,
            sourceId: credit.id,
            note: `Comp off for working on ${workDate}`,
            effectiveFrom: pending.workDate,
            effectiveTo: toDate(expiresOn),
            createdByUserId: args.reviewerUserId,
          },
        });

        const updated = await tx.compOffRequest.updateMany({
          where: { id: pending.id, organizationId: args.organizationId, status: "pending" },
          data: {
            status: "approved",
            reviewedByMembershipId: args.reviewerMembershipId,
            reviewedAt: new Date(),
            decisionNote: args.decisionNote ?? null,
            compOffCreditId: credit.id,
          },
        });
        if (updated.count !== 1) throw new HttpError(409, COMP_OFF_MESSAGES.notPending);

        await writeAuditLog(tx, {
          organizationId: args.organizationId,
          actorUserId: args.reviewerUserId,
          actorName: args.reviewerName,
          action: "UPDATE",
          entityType: "comp_off_request",
          entityId: pending.id,
          feature: "leave",
          description: `Approved ${pending.amount} comp-off day(s) for ${workDate}, valid until ${expiresOn}.`,
          metadata: {
            status: "approved",
            compOffCreditId: credit.id,
            expiresOn,
            decisionNote: args.decisionNote ?? null,
          },
        });

        return tx.compOffRequest.findFirstOrThrow({
          where: { id: pending.id },
          include: compOffRequestInclude,
        });
      })
      .catch((error: unknown) => {
        if (isUniqueViolation(error)) throw new HttpError(409, COMP_OFF_MESSAGES.duplicate);
        throw error;
      });

    await notifyCompOffDecision(
      { ...approved, expiresOn: approved.credit?.expiresOn ?? null },
      { membershipId: args.reviewerMembershipId, name: args.reviewerName },
      args.decisionNote,
    );
    return approved;
  },
);

export const rejectCompOffRequest = withRequestIndex(
  "comp_off",
  async (args: {
    organizationId: string;
    requestId: string;
    reviewerMembershipId: string | null;
    reviewerUserId: string;
    reviewerName: string | null;
    decisionNote: string;
    allowSelfApproval?: boolean;
  }) => {
    const rejected = await prisma.$transaction(async (tx) => {
      const pending = await loadForDecision(tx, args.organizationId, args.requestId);
      if (!args.allowSelfApproval) {
        assertNotOwnRequest(pending, args.reviewerMembershipId);
      }
      const updated = await tx.compOffRequest.updateMany({
        where: { id: pending.id, organizationId: args.organizationId, status: "pending" },
        data: {
          status: "rejected",
          liveKey: voidKeyFor(pending.id),
          reviewedByMembershipId: args.reviewerMembershipId,
          reviewedAt: new Date(),
          decisionNote: args.decisionNote,
        },
      });
      if (updated.count !== 1) throw new HttpError(409, COMP_OFF_MESSAGES.notPending);
      await writeAuditLog(tx, {
        organizationId: args.organizationId,
        actorUserId: args.reviewerUserId,
        actorName: args.reviewerName,
        action: "UPDATE",
        entityType: "comp_off_request",
        entityId: pending.id,
        feature: "leave",
        description: `Rejected comp-off request for ${dateKey(pending.workDate)}.`,
        metadata: { status: "rejected", decisionNote: args.decisionNote },
      });
      return tx.compOffRequest.findFirstOrThrow({
        where: { id: pending.id },
        include: compOffRequestInclude,
      });
    });

    await notifyCompOffDecision(
      rejected,
      { membershipId: args.reviewerMembershipId, name: args.reviewerName },
      args.decisionNote,
    );
    return rejected;
  },
);

/** Employees may withdraw their own request while it is still waiting for review. */
export const cancelCompOffRequest = withRequestIndex(
  "comp_off",
  async (args: {
    organizationId: string;
    requestId: string;
    membershipId: string;
    actorUserId: string;
    actorName: string | null;
  }) =>
    prisma.$transaction(async (tx) => {
      const row = await tx.compOffRequest.findFirst({
        where: { id: args.requestId, organizationId: args.organizationId },
      });
      if (!row || row.membershipId !== args.membershipId) {
        throw new HttpError(404, COMP_OFF_MESSAGES.notFound);
      }
      if (row.status !== "pending") throw new HttpError(409, COMP_OFF_MESSAGES.notCancellable);
      const updated = await tx.compOffRequest.updateMany({
        where: { id: row.id, organizationId: args.organizationId, status: "pending" },
        data: { status: "cancelled", liveKey: voidKeyFor(row.id), cancelledAt: new Date() },
      });
      if (updated.count !== 1) throw new HttpError(409, COMP_OFF_MESSAGES.notCancellable);
      await writeAuditLog(tx, {
        organizationId: args.organizationId,
        actorUserId: args.actorUserId,
        actorName: args.actorName,
        action: "CANCEL",
        entityType: "comp_off_request",
        entityId: row.id,
        feature: "leave",
        description: `Withdrew comp-off request for ${dateKey(row.workDate)}.`,
      });
      return tx.compOffRequest.findFirstOrThrow({
        where: { id: row.id },
        include: compOffRequestInclude,
      });
    }),
);

/** Stores proof for the employee's own pending request, replacing any earlier file. */
export const attachCompOffProof = withRequestIndex(
  "comp_off",
  async (args: {
    organizationId: string;
    requestId: string;
    membershipId: string;
    actorUserId: string;
    actorName: string | null;
    upload: SingleDocumentUpload;
  }) => {
    const row = await prisma.compOffRequest.findFirst({
      where: { id: args.requestId, organizationId: args.organizationId },
    });
    if (!row || row.membershipId !== args.membershipId) {
      throw new HttpError(404, COMP_OFF_MESSAGES.notFound);
    }
    if (row.status !== "pending") throw new HttpError(409, COMP_OFF_MESSAGES.proofNotAttachable);

    const storageKey = documentStorageKeyFor(args.upload.fileName);
    const storage = getBlobStorage();
    await storage.putObject(
      compOffProofObjectKey(args.organizationId, row.id, storageKey),
      args.upload.buffer,
      args.upload.mime,
    );

    const updated = await prisma.$transaction(async (tx) => {
      await tx.compOffRequest.update({
        where: { id: row.id },
        data: {
          proofStorageKey: storageKey,
          proofFileName: args.upload.fileName.slice(0, 255),
          proofMimeType: args.upload.mime,
          proofFileSize: args.upload.buffer.length,
        },
      });
      await writeAuditLog(tx, {
        organizationId: args.organizationId,
        actorUserId: args.actorUserId,
        actorName: args.actorName,
        action: "UPDATE",
        entityType: "comp_off_request",
        entityId: row.id,
        feature: "leave",
        description: `Attached proof to comp-off request for ${dateKey(row.workDate)}.`,
      });
      return tx.compOffRequest.findFirstOrThrow({
        where: { id: row.id },
        include: compOffRequestInclude,
      });
    });

    if (row.proofStorageKey) {
      try {
        await storage.deleteObject(
          compOffProofObjectKey(args.organizationId, row.id, row.proofStorageKey),
        );
      } catch {
        /* ignore missing prior */
      }
    }
    return updated;
  },
);

/** Reads the proof file. Callers check access to the request first. */
export const readCompOffProof = async (row: {
  id: string;
  organizationId: string;
  proofStorageKey: string | null;
  proofFileName: string | null;
  proofMimeType: string | null;
}) => {
  if (!row.proofStorageKey) throw new HttpError(404, COMP_OFF_MESSAGES.proofNotFound);
  try {
    const body = await getBlobStorage().getObject(
      compOffProofObjectKey(row.organizationId, row.id, row.proofStorageKey),
    );
    return {
      body,
      mime: row.proofMimeType || "application/octet-stream",
      fileName: row.proofFileName || "proof",
    };
  } catch {
    throw new HttpError(404, COMP_OFF_MESSAGES.proofNotFound);
  }
};

export const getCompOffRequest = (organizationId: string, requestId: string) =>
  prisma.compOffRequest.findFirst({
    where: { id: requestId, organizationId },
    include: compOffRequestInclude,
  });

const attachAttendance = async <
  T extends { organizationId: string; membershipId: string; workDate: Date },
>(
  rows: T[],
) => {
  if (!rows.length) return rows.map((row) => ({ ...row, attendance: null }));
  const records = await prisma.attendanceRecord.findMany({
    where: {
      organizationId: rows[0]!.organizationId,
      OR: rows.map((row) => ({ membershipId: row.membershipId, workDate: row.workDate })),
    },
    select: {
      membershipId: true,
      workDate: true,
      status: true,
      checkIn: true,
      checkOut: true,
      segments: { select: { checkIn: true, checkOut: true } },
    },
  });
  const byKey = new Map(
    records.map((record) => [`${record.membershipId}:${dateKey(record.workDate)}`, record]),
  );
  return rows.map((row) => {
    const record = byKey.get(`${row.membershipId}:${dateKey(row.workDate)}`);
    if (!record) return { ...row, attendance: null };
    const spans = record.segments.length
      ? record.segments
      : [{ checkIn: record.checkIn, checkOut: record.checkOut }];
    const workedMinutes = spans.reduce((sum, span) => {
      if (!span.checkIn || !span.checkOut) return sum;
      return (
        sum + Math.max(0, Math.round((span.checkOut.getTime() - span.checkIn.getTime()) / 60_000))
      );
    }, 0);
    return {
      ...row,
      attendance: {
        status: record.status,
        checkIn: record.checkIn,
        checkOut: record.checkOut,
        workedMinutes,
      },
    };
  });
};

export const listCompOffRequests = async (args: {
  organizationId: string;
  membershipIds?: string[];
  status?: string;
  from?: string;
  to?: string;
  limit?: number;
  /** Earlier employments of the one person listed. */
  earlier?: EmploymentPeriod[];
}) => {
  await expireCompOffCredits(prisma, { organizationId: args.organizationId });
  const status = ["pending", "approved", "rejected", "cancelled"].includes(args.status ?? "")
    ? (args.status as "pending" | "approved" | "rejected" | "cancelled")
    : undefined;
  const rows = await prisma.compOffRequest.findMany({
    where: {
      ...listScope(args, (before) => ({ workDate: { lt: before } })),
      ...(status ? { status } : {}),
      ...(args.from || args.to
        ? {
            workDate: {
              ...(args.from ? { gte: toDate(args.from) } : {}),
              ...(args.to ? { lte: toDate(args.to) } : {}),
            },
          }
        : {}),
    },
    include: compOffRequestInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(args.limit ?? 500, 1000),
  });
  return attachAttendance(rows);
};

/** Employee view: the comp-off leave type, what they hold, and what is waiting. */
export const compOffSummary = async (args: { organizationId: string; membershipId: string }) => {
  const leaveType = await findCompOffLeaveType(prisma, args.organizationId);
  if (!leaveType) return { enabled: false as const };
  await expireCompOffCredits(prisma, args);
  const [balance, credits, pending] = await Promise.all([
    balanceSummary(prisma, {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      leaveType,
    }),
    prisma.compOffCredit.findMany({
      where: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        leaveTypeId: leaveType.id,
      },
      select: { amount: true, consumedAmount: true, status: true, expiresOn: true },
    }),
    prisma.compOffRequest.findMany({
      where: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        status: "pending",
      },
      select: { amount: true },
    }),
  ]);
  let earned = 0;
  let used = 0;
  let expired = 0;
  let nextExpiry: Date | null = null;
  for (const credit of credits) {
    earned += parseUnits(credit.amount);
    used += parseUnits(credit.consumedAmount);
    const open = parseUnits(credit.amount) - parseUnits(credit.consumedAmount);
    if (credit.status === "expired") expired += Math.max(0, open);
    if (credit.status === "available" && open > 0 && credit.expiresOn) {
      if (!nextExpiry || credit.expiresOn < nextExpiry) nextExpiry = credit.expiresOn;
    }
  }
  return {
    enabled: true as const,
    leaveType: {
      id: leaveType.id,
      name: leaveType.name,
      validityDays: leaveType.compOffValidityDays,
    },
    available: balance.available,
    earned: formatUnits(earned),
    used: formatUnits(used),
    expired: formatUnits(expired),
    pendingRequested: formatUnits(pending.reduce((sum, row) => sum + parseUnits(row.amount), 0)),
    nextExpiry,
  };
};
