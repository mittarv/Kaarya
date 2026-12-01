import express, { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { receiveGroupLeaveEmail, validInboundToken } from "./leave-by-email.service.js";

const router = Router();

// The trusted mail receiver posts the original RFC 822 message. Restrict group
// posting to employees in Google Workspace; an email From header alone is not proof of identity.
router.post(
  "/:entityId",
  express.raw({ type: "message/rfc822", limit: "1mb" }),
  (req, res, next) => {
    void (async () => {
      const entityId = String(req.params.entityId);
      const settings = await prisma.leaveByEmailSettings.findUnique({
        where: { entityId },
        select: { sourceMode: true, inboundTokenHash: true },
      });
      const token = /^Bearer ([a-f0-9]{64})$/.exec(req.header("authorization") ?? "")?.[1] ?? "";
      if (
        settings?.sourceMode !== "group" ||
        !validInboundToken(token, settings.inboundTokenHash)
      ) {
        res.status(401).json({ success: false, message: "Invalid inbound credential." });
        return;
      }
      if (!Buffer.isBuffer(req.body) || !req.body.length) {
        res.status(400).json({ success: false, message: "A raw email is required." });
        return;
      }
      const active = await receiveGroupLeaveEmail({
        organizationId: entityId,
        source: req.body,
      });
      if (!active) {
        res.status(404).json({ success: false, message: "Leave by email is not enabled." });
        return;
      }
      res.status(202).json({ success: true });
    })().catch(next);
  },
);

export default router;
