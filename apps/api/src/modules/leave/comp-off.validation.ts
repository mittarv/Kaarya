import { z } from "zod";
import { COMP_OFF_DAY_PORTIONS, COMP_OFF_MESSAGES } from "./comp-off.constants.js";
import { LEAVE_MESSAGES } from "./leave.constants.js";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, LEAVE_MESSAGES.dateInvalid);

const failure = (error: z.ZodError) => ({
  ok: false as const,
  message: error.issues[0]?.message ?? LEAVE_MESSAGES.fieldsInvalid,
  fields: Object.fromEntries(
    error.issues.map((issue) => [String(issue.path[0] ?? "form"), issue.message]),
  ),
});

export const parseCreateCompOffRequest = (body: unknown) => {
  const parsed = z
    .object({
      workDate: dateSchema,
      dayPortion: z.enum(COMP_OFF_DAY_PORTIONS),
      reason: z.string().trim().min(1, COMP_OFF_MESSAGES.reasonRequired).max(500),
    })
    .safeParse(body);
  return parsed.success ? { ok: true as const, values: parsed.data } : failure(parsed.error);
};

export const parseCompOffApprove = (body: unknown) => {
  const parsed = z
    .object({ decisionNote: z.string().trim().max(500).optional().nullable() })
    .safeParse(body ?? {});
  return parsed.success
    ? { ok: true as const, values: { decisionNote: parsed.data.decisionNote || null } }
    : failure(parsed.error);
};

export const parseCompOffReject = (body: unknown) => {
  const parsed = z
    .object({
      decisionNote: z.string().trim().min(1, COMP_OFF_MESSAGES.rejectNoteRequired).max(500),
    })
    .safeParse(body ?? {});
  return parsed.success ? { ok: true as const, values: parsed.data } : failure(parsed.error);
};
