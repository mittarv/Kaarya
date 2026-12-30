import { z } from "zod";
import { computeDayCount, rangesOverlap, type LeaveDateRange } from "./leave-units.js";
import { HALF_DAY_VALUES, LEAVE_MESSAGES, type HalfDayValue } from "./leave.constants.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, LEAVE_MESSAGES.dateInvalid);
const halfDaySchema = z.enum(HALF_DAY_VALUES).nullable().optional();

export type CreateLeaveRequestInput = {
  membershipId?: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay?: HalfDayValue | null;
  endHalfDay?: HalfDayValue | null;
  reason?: string | null;
};

export type AdjustBalanceInput = {
  membershipId: string;
  leaveTypeId: string;
  amount: string;
  note: string;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
};

export type DecisionInput = {
  decisionNote?: string | null;
  cancelReason?: string | null;
  /** Cancel only this date of the leave (YYYY-MM-DD). */
  date?: string;
};

export const parseCreateLeaveRequest = (body: unknown) => {
  const schema = z.object({
    membershipId: z.string().trim().min(1).optional(),
    leaveTypeId: z.string().trim().min(1, LEAVE_MESSAGES.leaveTypeRequired),
    startDate: dateSchema,
    endDate: dateSchema,
    startHalfDay: halfDaySchema,
    endHalfDay: halfDaySchema,
    reason: z.string().trim().max(2000).optional().nullable(),
    payrollOverrideReason: z.string().trim().max(500).optional().nullable(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false as const,
      message: first?.message ?? LEAVE_MESSAGES.fieldsInvalid,
      fields: Object.fromEntries(
        parsed.error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message]),
      ),
    };
  }
  if (parsed.data.endDate < parsed.data.startDate) {
    return {
      ok: false as const,
      message: LEAVE_MESSAGES.endBeforeStart,
      fields: { endDate: LEAVE_MESSAGES.endBeforeStart },
    };
  }
  const dayCount = computeDayCount({
    startDate: parsed.data.startDate,
    endDate: parsed.data.endDate,
    startHalfDay: parsed.data.startHalfDay ?? null,
    endHalfDay: parsed.data.endHalfDay ?? null,
  });
  return {
    ok: true as const,
    values: {
      ...parsed.data,
      startHalfDay: parsed.data.startHalfDay ?? null,
      endHalfDay: parsed.data.endHalfDay ?? null,
      reason: parsed.data.reason?.trim() || null,
      dayCount,
    },
  };
};

export const parseAdjustBalance = (body: unknown) => {
  const schema = z.object({
    membershipId: z.string().trim().min(1, LEAVE_MESSAGES.membershipRequired),
    leaveTypeId: z.string().trim().min(1, LEAVE_MESSAGES.leaveTypeRequired),
    amount: z
      .string()
      .trim()
      .regex(/^-?\d+(\.\d{1,2})?$/, LEAVE_MESSAGES.amountRequired)
      .refine((value) => Number(value) !== 0, LEAVE_MESSAGES.amountZero),
    note: z.string().trim().min(1, LEAVE_MESSAGES.noteRequired).max(500),
    effectiveFrom: dateSchema.optional().nullable(),
    effectiveTo: dateSchema.optional().nullable(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false as const,
      message: first?.message ?? LEAVE_MESSAGES.fieldsInvalid,
      fields: Object.fromEntries(
        parsed.error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message]),
      ),
    };
  }
  return {
    ok: true as const,
    values: {
      ...parsed.data,
      effectiveFrom: parsed.data.effectiveFrom ?? null,
      effectiveTo: parsed.data.effectiveTo ?? null,
    } satisfies AdjustBalanceInput,
  };
};

export const parseDecision = (body: unknown) => {
  const schema = z.object({
    decisionNote: z.string().trim().max(500).optional().nullable(),
    cancelReason: z.string().trim().max(500).optional().nullable(),
    date: z.iso.date().optional(),
  });
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? LEAVE_MESSAGES.fieldsInvalid,
    };
  }
  return {
    ok: true as const,
    values: {
      decisionNote: parsed.data.decisionNote?.trim() || null,
      cancelReason: parsed.data.cancelReason?.trim() || null,
      ...(parsed.data.date ? { date: parsed.data.date } : {}),
    } satisfies DecisionInput,
  };
};

export const parseRejectDecision = (body: unknown) => {
  const schema = z.object({
    decisionNote: z.string().trim().min(1, LEAVE_MESSAGES.rejectNoteRequired).max(500),
  });
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? LEAVE_MESSAGES.rejectNoteRequired,
      fields: { decisionNote: LEAVE_MESSAGES.rejectNoteRequired },
    };
  }
  return {
    ok: true as const,
    values: { decisionNote: parsed.data.decisionNote.trim() },
  };
};

export { computeDayCount, rangesOverlap };
export type { LeaveDateRange };
