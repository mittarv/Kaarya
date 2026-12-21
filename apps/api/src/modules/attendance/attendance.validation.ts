import { z } from "zod";
import {
  ATTENDANCE_MESSAGES,
  ATTENDANCE_STATUSES,
  REGULARIZATION_STATUSES,
} from "./attendance.constants.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use dates in YYYY-MM-DD format.");
const dateTimeSchema = z.string().datetime({ offset: true }).or(z.string().datetime());
const statusSchema = z.enum(ATTENDANCE_STATUSES);

export const parseListQuery = (query: Record<string, unknown>) => {
  const schema = z.object({
    membershipId: z.string().trim().min(1).optional(),
    departmentId: z.string().trim().min(1).optional(),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    // Legacy absent records remain filterable, but cannot be proposed in writes.
    status: statusSchema.or(z.literal("absent")).optional(),
    shiftTypeId: z.string().trim().min(1).optional(),
    search: z.string().trim().max(100).optional(),
    includeStatusCounts: z.enum(["true", "false"]).optional(),
    sortBy: z.literal("first_check_in").optional(),
    page: z.coerce.number().int().min(1).default(1),
    perPage: z.coerce.number().int().min(1).max(100).default(20),
  });
  const parsed = schema.safeParse(query);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      ok: false as const,
      message: first?.message ?? ATTENDANCE_MESSAGES.fieldsInvalid,
    };
  }
  if (parsed.data.from && parsed.data.to && parsed.data.to < parsed.data.from) {
    return { ok: false as const, message: "End date must be on or after the start date." };
  }
  return { ok: true as const, values: parsed.data };
};

export const parseCreateRegularization = (body: unknown) => {
  const schema = z.object({
    attendanceRecordId: z.string().trim().min(1).optional(),
    /** Lets employees fix a day with no record yet, e.g. one they never checked in on. */
    workDate: dateSchema.optional(),
    proposedCheckIn: dateTimeSchema.optional().nullable(),
    proposedCheckOut: dateTimeSchema.optional().nullable(),
    proposedStatus: z.enum(REGULARIZATION_STATUSES).optional().nullable(),
    reason: z.string().trim().min(1).max(500),
    payrollOverrideReason: z.string().trim().max(500).optional().nullable(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? ATTENDANCE_MESSAGES.fieldsInvalid,
    };
  }
  if (!parsed.data.attendanceRecordId && !parsed.data.workDate) {
    return { ok: false as const, message: "Pick the day you want to correct." };
  }
  if (
    parsed.data.proposedCheckIn &&
    parsed.data.proposedCheckOut &&
    Date.parse(parsed.data.proposedCheckOut) <= Date.parse(parsed.data.proposedCheckIn)
  ) {
    return { ok: false as const, message: "Check-out must be after check-in." };
  }
  if (
    !parsed.data.proposedCheckIn &&
    !parsed.data.proposedCheckOut &&
    !parsed.data.proposedStatus
  ) {
    return {
      ok: false as const,
      message: "Propose at least one of check-in, check-out, or status.",
    };
  }
  return { ok: true as const, values: parsed.data };
};

export const parseRegularizationDecision = (body: unknown) => {
  const schema = z.object({
    decision: z.enum(["approve", "reject"]),
    decisionNote: z.string().trim().max(500).optional().nullable(),
    payrollOverrideReason: z.string().trim().max(500).optional().nullable(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? ATTENDANCE_MESSAGES.fieldsInvalid,
    };
  }
  if (parsed.data.decision === "reject" && !parsed.data.decisionNote?.trim()) {
    return { ok: false as const, message: "A reason is required when rejecting." };
  }
  return { ok: true as const, values: parsed.data };
};

export const parseBulkCorrect = (body: unknown) => {
  const correctionSchema = z.object({
    recordId: z.string().trim().min(1),
    segmentId: z.string().trim().min(1).optional(),
    status: statusSchema.optional(),
    checkIn: dateTimeSchema.optional().nullable(),
    checkOut: dateTimeSchema.optional().nullable(),
  });
  const schema = z.object({
    confirm: z.literal(true),
    reason: z.string().trim().min(1).max(500),
    corrections: z.array(correctionSchema).min(1).max(200),
    payrollOverrideReason: z.string().trim().max(500).optional().nullable(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.path[0] === "confirm") {
      return { ok: false as const, message: ATTENDANCE_MESSAGES.bulkConfirmRequired };
    }
    return {
      ok: false as const,
      message: issue?.message ?? ATTENDANCE_MESSAGES.fieldsInvalid,
    };
  }
  return { ok: true as const, values: parsed.data };
};

export const parsePunch = (body: unknown) => {
  const schema = z.object({
    action: z.enum(["check_in", "check_out"]).optional(),
    payrollOverrideReason: z.string().trim().max(500).optional().nullable(),
  });
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    return { ok: false as const, message: ATTENDANCE_MESSAGES.fieldsInvalid };
  }
  return { ok: true as const, values: parsed.data };
};

export const parseSubmitMissedCheckout = (body: unknown) => {
  const schema = z.object({
    attendanceRecordId: z.string().trim().min(1, "Attendance record is required."),
    checkOut: dateTimeSchema,
    reason: z
      .string({ error: ATTENDANCE_MESSAGES.missedCheckoutReasonRequired })
      .trim()
      .min(1, ATTENDANCE_MESSAGES.missedCheckoutReasonRequired)
      .max(500),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? ATTENDANCE_MESSAGES.fieldsInvalid,
    };
  }
  if (Number.isNaN(Date.parse(parsed.data.checkOut))) {
    return { ok: false as const, message: "Enter a valid check-out date and time." };
  }
  return { ok: true as const, values: parsed.data };
};

export const parseCompOffCredit = (body: unknown) => {
  const schema = z.object({
    membershipId: z.string().trim().min(1).optional(),
    leaveTypeId: z.string().trim().min(1),
    sourceWorkDate: dateSchema,
    amount: z.string().trim().min(1),
    sourceNote: z.string().trim().max(500).optional().nullable(),
    attendanceRecordId: z.string().trim().min(1, ATTENDANCE_MESSAGES.compOffSourceRequired),
    payrollOverrideReason: z.string().trim().max(500).optional().nullable(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? ATTENDANCE_MESSAGES.fieldsInvalid,
    };
  }
  return { ok: true as const, values: parsed.data };
};

export const parseCompOffConsume = (body: unknown) => {
  const schema = z.object({
    leaveRequestId: z.string().trim().min(1),
    compOffCreditIds: z.array(z.string().trim().min(1)).min(1).optional(),
  });
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? ATTENDANCE_MESSAGES.fieldsInvalid,
    };
  }
  return { ok: true as const, values: parsed.data };
};
