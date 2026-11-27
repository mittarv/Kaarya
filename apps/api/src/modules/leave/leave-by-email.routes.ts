import { Router, type NextFunction, type Response } from "express";
import { z } from "zod";
import { decryptSecret } from "../../lib/crypto.js";
import { HttpError } from "../../lib/http.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAnyPermission,
  requireAuth,
  requireOrgMember,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { testLeaveMailboxConnection } from "./leave-by-email.imap.js";
import { saveLeaveByEmailSettings, safeLeaveByEmailSettings } from "./leave-by-email.service.js";

const router = Router();
router.use(requireAuth, requireOrgMember, requireModuleEnabled("leave_by_email"));

const credentialsSchema = z.object({
  aliasAddress: z.string().trim().email().max(191),
  host: z
    .string()
    .trim()
    .min(1)
    .max(253)
    .regex(/^[a-zA-Z0-9.-]+$/, "Enter the IMAP server hostname."),
  port: z
    .number()
    .int()
    .refine((value) => value === 993, "Use secure IMAP on port 993."),
  username: z.string().trim().min(1).max(191),
  password: z.string().max(4096).optional().default(""),
  defaultLeaveTypeId: z.string().trim().min(1).max(191),
});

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
        ...(settings ? safeLeaveByEmailSettings(settings) : { configured: false }),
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

router.post(
  "/test-connection",
  requireConfigurationAccess,
  runAsync(async (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Check the mailbox settings.");
    }
    let password = parsed.data.password;
    if (!password) {
      const current = await prisma.leaveByEmailSettings.findUnique({
        where: { entityId: req.organizationId! },
        select: {
          imapPasswordCipher: true,
          imapHost: true,
          imapUsername: true,
          imapPort: true,
        },
      });
      if (
        current &&
        current.imapHost.toLowerCase() === parsed.data.host.toLowerCase() &&
        current.imapUsername.toLowerCase() === parsed.data.username.toLowerCase() &&
        current.imapPort === parsed.data.port
      ) {
        password = decryptSecret(current.imapPasswordCipher);
      }
    }
    if (!password) throw new HttpError(400, "Enter the mailbox password to test the connection.");

    try {
      const result = await testLeaveMailboxConnection({
        host: parsed.data.host,
        port: parsed.data.port,
        username: parsed.data.username,
        password,
      });
      res.json({
        success: true,
        data: { mailboxName: result.mailboxName, message: "Mailbox connection successful." },
      });
    } catch {
      throw new HttpError(
        400,
        "Could not connect to the mailbox. Check the server, username, password and IMAP access.",
      );
    }
  }),
);

router.put(
  "/settings",
  requireConfigurationAccess,
  runAsync(async (req, res) => {
    const parsed = credentialsSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(400, parsed.error.issues[0]?.message ?? "Check the mailbox settings.");
    }
    const saved = await saveLeaveByEmailSettings(req.organizationId!, parsed.data);
    res.json({ success: true, data: safeLeaveByEmailSettings(saved) });
  }),
);

export default router;
