import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireSuperadmin, type AuthedRequest } from "../../middleware/auth.js";
import { getSmtpConfig } from "../notifications/mailer.js";

const instanceRouter = Router();

const smtpSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().positive(),
  username: z.string().min(1),
  password: z.string().optional(),
  fromEmail: z.string().email(),
  fromName: z.string().min(1).optional(),
});

instanceRouter.get("/smtp", requireAuth, requireSuperadmin, async (_req, res) => {
  const config = await getSmtpConfig();
  const stored = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
  const fromEnvironment = config?.source === "environment";
  res.json({
    success: true,
    data: {
      configured: Boolean(config),
      source: config?.source ?? null,
      isEditable: !fromEnvironment,
      host: config?.host ?? "smtp.gmail.com",
      port: config?.port ?? 587,
      username: config?.username ?? "",
      fromEmail: config?.fromEmail ?? "",
      fromName: config?.fromName ?? "MittArv HRMS",
      passwordSet: Boolean(config?.password),
      storedInDatabase: Boolean(stored),
    },
  });
});

instanceRouter.put("/smtp", requireAuth, requireSuperadmin, async (req: AuthedRequest, res) => {
  const current = await getSmtpConfig();
  if (current?.source === "environment") {
    res.status(409).json({
      success: false,
      message: "SMTP is configured from environment and cannot be edited here.",
    });
    return;
  }
  const parsed = smtpSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid SMTP settings.",
    });
    return;
  }

  const existing = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
  const password = parsed.data.password?.trim() || existing?.password;
  if (!password) {
    res.status(400).json({ success: false, message: "SMTP password is required." });
    return;
  }

  const saved = await prisma.smtpSettings.upsert({
    where: { id: 1 },
    update: {
      host: parsed.data.host.trim(),
      port: parsed.data.port,
      username: parsed.data.username.trim(),
      password,
      fromEmail: parsed.data.fromEmail.trim(),
      fromName: parsed.data.fromName?.trim() || "MittArv HRMS",
    },
    create: {
      id: 1,
      host: parsed.data.host.trim(),
      port: parsed.data.port,
      username: parsed.data.username.trim(),
      password,
      fromEmail: parsed.data.fromEmail.trim(),
      fromName: parsed.data.fromName?.trim() || "MittArv HRMS",
    },
  });

  res.json({
    success: true,
    message: "Instance mail settings saved.",
    data: {
      configured: true,
      source: "database",
      isEditable: true,
      host: saved.host,
      port: saved.port,
      username: saved.username,
      fromEmail: saved.fromEmail,
      fromName: saved.fromName,
      passwordSet: true,
      storedInDatabase: true,
    },
  });
});

export default instanceRouter;
