import { Router, type Response } from "express";
import { z } from "zod";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import * as rewards from "./reward-cycle.service.js";
import {
  serializeBallot,
  serializeBallotSubmitResult,
  serializeCandidates,
  serializeHighlights,
  serializeMyDashboard,
  serializeMyNomination,
  serializeVoteResult,
} from "./serialize-rewards.js";

const router = Router();

const participate = [
  requireAuth,
  requirePermission("rewards.self.participate"),
  requireModuleEnabled("rewards"),
] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const participant = (req: AuthedRequest) => ({
  entityId: req.organizationId!,
  membershipId: req.membershipId ?? null,
  permissions: req.permissions ?? [],
});

const parse = <T extends z.ZodType>(schema: T, body: unknown, res: Response) => {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      code: "validation_error",
      message: parsed.error.issues[0]?.message ?? "Check the form and try again.",
    });
    return null;
  }
  return parsed.data as z.infer<T>;
};

const citationSchema = z.string().max(20_000);

/** GET /api/org/me/rewards?year= — current cycle, my status, and the year's history. */
router.get("/", ...participate, async (req: AuthedRequest, res) => {
  const requested = Number(req.query.year);
  const year =
    Number.isInteger(requested) && requested >= 2000 && requested <= 2100
      ? requested
      : (await rewards.currentPeriod(req.organizationId!)).year;
  const data = await rewards.myDashboard({ ...participant(req), year });
  res.json({ success: true, data: serializeMyDashboard(data) });
});

/** GET /api/org/me/rewards/highlights — latest winners for the dashboard card. */
router.get("/highlights", ...participate, async (req: AuthedRequest, res) => {
  const data = await rewards.latestHighlights(req.organizationId!, req.membershipId ?? null);
  res.json({ success: true, data: serializeHighlights(data) });
});

/** GET /api/org/me/rewards/candidates — colleagues I can nominate. */
router.get("/candidates", ...participate, async (req: AuthedRequest, res) => {
  const rows = await rewards.nominationCandidates(participant(req));
  res.json({ success: true, data: serializeCandidates(rows) });
});

router.post("/nominations", ...participate, async (req: AuthedRequest, res) => {
  const body = parse(
    z.object({ nomineeMembershipId: z.string().trim().min(1).max(191), citation: citationSchema }),
    req.body,
    res,
  );
  if (!body) return;
  const row = await rewards.createNomination({ ...participant(req), ...body });
  res.status(201).json({ success: true, data: serializeMyNomination(row) });
});

router.patch("/nominations/:id", ...participate, async (req: AuthedRequest, res) => {
  const body = parse(z.object({ citation: citationSchema }), req.body, res);
  if (!body) return;
  const row = await rewards.editNomination({
    ...participant(req),
    nominationId: paramId(req.params.id),
    citation: body.citation,
  });
  res.json({ success: true, data: serializeMyNomination(row) });
});

router.post("/nominations/:id/withdraw", ...participate, async (req: AuthedRequest, res) => {
  const row = await rewards.withdrawNomination({
    ...participant(req),
    nominationId: paramId(req.params.id),
  });
  res.json({ success: true, data: serializeMyNomination(row) });
});

/** GET /api/org/me/rewards/ballot — nominees and group citations. Never vote counts. */
router.get("/ballot", ...participate, async (req: AuthedRequest, res) => {
  const category = typeof req.query.category === "string" ? req.query.category : undefined;
  const data = await rewards.myBallot({ ...participant(req), category });
  res.json({ success: true, data: serializeBallot(data) });
});

/** PUT /api/org/me/rewards/vote — cast or change my one vote. */
router.put("/vote", ...participate, async (req: AuthedRequest, res) => {
  const body = parse(
    z.object({
      nomineeMembershipId: z.string().trim().min(1).max(191),
      category: z.string().trim().min(1).max(24).optional(),
    }),
    req.body,
    res,
  );
  if (!body) return;
  const outcome = await rewards.castVote({ ...participant(req), ...body });
  res.json({ success: true, data: serializeVoteResult(outcome) });
});

router.delete("/vote", ...participate, async (req: AuthedRequest, res) => {
  const category = typeof req.query.category === "string" ? req.query.category : undefined;
  const { cycle } = await rewards.removeVote({ ...participant(req), category });
  res.json({ success: true, data: serializeVoteResult({ cycle, vote: null }) });
});

/** POST /api/org/me/rewards/ballot/submit — validate and save all eligible category votes. */
router.post("/ballot/submit", ...participate, async (req: AuthedRequest, res) => {
  const body = parse(
    z.object({
      votes: z
        .array(
          z.object({
            category: z.string().trim().min(1).max(24),
            nomineeMembershipId: z.string().trim().min(1).max(191),
          }),
        )
        .min(1)
        .max(25),
    }),
    req.body,
    res,
  );
  if (!body) return;
  const outcome = await rewards.submitBallot({ ...participant(req), votes: body.votes });
  res.json({ success: true, data: serializeBallotSubmitResult(outcome) });
});

export default router;
