import { Router, type NextFunction, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import {
  requireAnyPermission,
  requireAuth,
  requireOrgMember,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { z } from "zod";
import { HttpError } from "../../lib/http.js";
import {
  DEFAULT_LEAVE_EMAIL_POLL_TIMES,
  safeLeaveByEmailSettings,
  updateLeaveEmailPollTimes,
} from "./leave-by-email.service.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("leave_by_email"));

type AsyncRoute = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void> | void;
const runAsync =
  (handler: AsyncRoute) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    void Promise.resolve(handler(req, res, next)).catch(next);
  };

const requireConfigurationAccess = requireAnyPermission("policies.configure", "leave.edit");

router.get(
  "/settings",
  requireConfigurationAccess,
  runAsync(async (req, res) => {
    const [settings, activity, leaveTypes] = await Promise.all([
      prisma.leaveByEmailSettings.findUnique({ where: { entityId: req.organizationId! } }),
      prisma.leaveByEmailMessage.findMany({
        where: { organizationId: req.organizationId! },
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          senderEmail: true,
          startDate: true,
          endDate: true,
          result: true,
          detail: true,
          createdAt: true,
        },
      }),
      prisma.leaveType.findMany({
        where: { organizationId: req.organizationId!, status: "active", compOff: false },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      }),
    ]);
    res.json({
      success: true,
      data: {
        ...(settings
          ? safeLeaveByEmailSettings(settings)
          : { configured: false, pollTimes: [...DEFAULT_LEAVE_EMAIL_POLL_TIMES] }),
        activity: activity.map((row) => ({
          id: row.id,
          senderEmail: row.senderEmail,
          startDate: row.startDate.toISOString().slice(0, 10),
          endDate: row.endDate.toISOString().slice(0, 10),
          result: row.result,
          detail: row.detail,
          createdAt: row.createdAt.toISOString(),
        })),
        leaveTypes: leaveTypes.map((leaveType) => ({ id: leaveType.id, name: leaveType.name })),
      },
    });
  }),
);

router.patch(
  "/schedule",
  requireConfigurationAccess,
  runAsync(async (req, res) => {
    const parsed = z
      .object({ pollTimes: z.array(z.string().trim()).min(1).max(2) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Choose one or two check times." });
      return;
    }
    try {
      const pollTimes = await updateLeaveEmailPollTimes(req.organizationId!, parsed.data.pollTimes);
      res.json({ success: true, data: { pollTimes } });
    } catch (error) {
      if (error instanceof HttpError) {
        res.status(error.status).json({ success: false, message: error.message });
        return;
      }
      throw error;
    }
  }),
);

export default router;
