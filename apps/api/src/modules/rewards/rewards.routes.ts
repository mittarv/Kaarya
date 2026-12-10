import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName } from "../../lib/audit.js";
import {
  requireAnyPermission,
  requireAuth,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import * as rewards from "./reward-cycle.service.js";
import {
  serializeAwardCategory,
  serializeCycle,
  serializeCycleDetail,
  serializeCycleList,
  serializeNominationRemoval,
  serializeResults,
  serializeSavedGroupCitation,
} from "./serialize-rewards.js";

const router = Router();

const view = [
  requireAuth,
  requireAnyPermission("rewards.view", "rewards.manage", "rewards.announce"),
  requireModuleEnabled("rewards"),
] as const;
const manage = [
  requireAuth,
  requirePermission("rewards.manage"),
  requireModuleEnabled("rewards"),
] as const;
const announce = [
  requireAuth,
  requirePermission("rewards.announce"),
  requireModuleEnabled("rewards"),
] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const actorOf = (req: AuthedRequest): rewards.RewardActor => ({
  membershipId: req.membershipId ?? null,
  userId: req.user?.id ?? null,
  name: actorDisplayName(req.user),
});

const instant = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value));

const winnersSchema = z.object({
  winners: z.record(z.string().min(1).max(24), z.array(z.string().trim().min(1).max(191)).max(20)),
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

/** GET /api/org/rewards — every cycle for this entity, newest first. */
router.get("/", ...view, async (req: AuthedRequest, res) => {
  const data = await rewards.listCycles(req.organizationId!);
  res.json({ success: true, data: serializeCycleList(data) });
});

router.get("/categories", ...view, async (req: AuthedRequest, res) => {
  const data = await rewards.listAwardCategories(req.organizationId!);
  res.json({ success: true, data: data.map(serializeAwardCategory) });
});

router.post("/categories", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(
    z.object({
      name: z.string().trim().min(3).max(80),
      description: z.string().trim().min(3).max(240),
    }),
    req.body,
    res,
  );
  if (!body) return;
  const data = await rewards.createAwardCategory({
    entityId: req.organizationId!,
    actor: actorOf(req),
    ...body,
  });
  res.status(201).json({ success: true, data: serializeAwardCategory(data) });
});

/** POST /api/org/rewards — start nominations for a month. */
router.post("/", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(
    z.object({
      year: z.number().int().min(2000).max(2100),
      month: z.number().int().min(1).max(12),
      nominationClosesAt: instant,
    }),
    req.body,
    res,
  );
  if (!body) return;
  const cycle = await rewards.startCycle({
    entityId: req.organizationId!,
    actor: actorOf(req),
    ...body,
  });
  res.status(201).json({ success: true, data: serializeCycle(cycle) });
});

/** POST /api/org/rewards/nominations/:id/remove — take a nomination off the ballot. */
router.post("/nominations/:id/remove", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(z.object({ reason: z.string().max(2000) }), req.body, res);
  if (!body) return;
  const outcome = await rewards.removeNomination({
    entityId: req.organizationId!,
    nominationId: paramId(req.params.id),
    reason: body.reason,
    actor: actorOf(req),
  });
  res.json({ success: true, data: serializeNominationRemoval(outcome) });
});

/** GET /api/org/rewards/:id — review detail: nominees, citations, group citations, counts. */
router.get("/:id", ...view, async (req: AuthedRequest, res) => {
  const data = await rewards.cycleDetail(req.organizationId!, paramId(req.params.id));
  res.json({ success: true, data: serializeCycleDetail(data) });
});

/** GET /api/org/rewards/:id/results — tallies per award with ties flagged. */
router.get("/:id/results", ...view, async (req: AuthedRequest, res) => {
  const data = await rewards.results(req.organizationId!, paramId(req.params.id));
  res.json({ success: true, data: serializeResults(data) });
});

const phaseInput = (req: AuthedRequest) => ({
  entityId: req.organizationId!,
  cycleId: paramId(req.params.id),
  actor: actorOf(req),
});

/** PATCH /api/org/rewards/:id/deadline — move the open phase's closing date. */
router.patch("/:id/deadline", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(
    z.object({ which: z.enum(["nomination", "voting"]), closesAt: instant }),
    req.body,
    res,
  );
  if (!body) return;
  const cycle = await rewards.editDeadline({ ...phaseInput(req), ...body });
  res.json({ success: true, data: serializeCycle(cycle) });
});

router.post("/:id/close-nominations", ...manage, async (req: AuthedRequest, res) => {
  const cycle = await rewards.closeNominations(phaseInput(req));
  res.json({ success: true, data: serializeCycle(cycle) });
});

router.post("/:id/open-voting", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(z.object({ votingClosesAt: instant }), req.body, res);
  if (!body) return;
  const cycle = await rewards.openVoting({ ...phaseInput(req), ...body });
  res.json({ success: true, data: serializeCycle(cycle) });
});

router.post("/:id/close-voting", ...manage, async (req: AuthedRequest, res) => {
  const cycle = await rewards.closeVoting(phaseInput(req));
  res.json({ success: true, data: serializeCycle(cycle) });
});

router.post("/:id/reopen-nominations", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(z.object({ nominationClosesAt: instant }), req.body, res);
  if (!body) return;
  const cycle = await rewards.reopenNominations({ ...phaseInput(req), ...body });
  res.json({ success: true, data: serializeCycle(cycle) });
});

router.post("/:id/reopen-voting", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(z.object({ votingClosesAt: instant }), req.body, res);
  if (!body) return;
  const cycle = await rewards.reopenVoting({ ...phaseInput(req), ...body });
  res.json({ success: true, data: serializeCycle(cycle) });
});

/** PUT /api/org/rewards/:id/group-citations/:membershipId — HR's combined citation. */
router.put("/:id/group-citations/:membershipId", ...manage, async (req: AuthedRequest, res) => {
  const body = parse(z.object({ text: z.string().max(20_000) }), req.body, res);
  if (!body) return;
  const row = await rewards.saveGroupCitation({
    ...phaseInput(req),
    nomineeMembershipId: paramId(req.params.membershipId),
    text: body.text,
  });
  res.json({ success: true, data: serializeSavedGroupCitation(row) });
});

router.post("/:id/announce", ...announce, async (req: AuthedRequest, res) => {
  const body = parse(winnersSchema, req.body, res);
  if (!body) return;
  const cycle = await rewards.announceWinners({ ...phaseInput(req), winners: body.winners });
  res.json({ success: true, data: serializeCycle(cycle) });
});

router.post("/:id/end-without-winners", ...announce, async (req: AuthedRequest, res) => {
  const cycle = await rewards.endWithoutWinners(phaseInput(req));
  res.json({ success: true, data: serializeCycle(cycle) });
});

router.post("/:id/correct-announcement", ...announce, async (req: AuthedRequest, res) => {
  const body = parse(winnersSchema, req.body, res);
  if (!body) return;
  const cycle = await rewards.correctAnnouncement({ ...phaseInput(req), winners: body.winners });
  res.json({ success: true, data: serializeCycle(cycle) });
});

export default router;
