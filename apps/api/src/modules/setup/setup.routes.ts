import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { buildColorScheme } from "../../lib/colors.js";
import { prisma } from "../../lib/prisma.js";
import { hashPassword } from "../../lib/password.js";
import { signAuthToken } from "../../lib/jwt.js";
import { sendMail } from "../notifications/mailer.js";

const setupRouter = Router();

const smtpSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().positive(),
  username: z.string().min(1),
  password: z.string().min(1),
  fromEmail: z.string().email(),
  fromName: z.string().min(1).optional(),
});

const setupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  smtp: smtpSchema,
});

setupRouter.get("/status", async (_req, res) => {
  const state = await prisma.setupState.findUnique({ where: { id: 1 } });
  res.json({
    success: true,
    data: {
      completed: Boolean(state?.completed),
      smtpConfigured:
        Boolean(env.SMTP_HOST) ||
        Boolean(env.smtp.user && env.smtp.pass) ||
        Boolean(await prisma.smtpSettings.findUnique({ where: { id: 1 } })),
    },
  });
});

setupRouter.post("/complete", async (req, res) => {
  const existing = await prisma.setupState.findUnique({ where: { id: 1 } });
  if (existing?.completed) {
    res.status(409).json({ success: false, message: "Setup is already complete." });
    return;
  }

  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid setup data." });
    return;
  }

  const { email, password, firstName, lastName, phone, smtp } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: normalizedEmail,
        passwordHash: await hashPassword(password),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone?.trim() || null,
        isPlatformSuperadmin: true,
        colorScheme: buildColorScheme({
          primary: "#0f766e",
          secondary: "#0284c7",
          accent: "#36d399",
        }),
      },
    });

    await tx.smtpSettings.upsert({
      where: { id: 1 },
      update: {
        host: smtp.host,
        port: smtp.port,
        username: smtp.username,
        password: smtp.password,
        fromEmail: smtp.fromEmail,
        fromName: smtp.fromName ?? "MittArv HRMS",
      },
      create: {
        id: 1,
        host: smtp.host,
        port: smtp.port,
        username: smtp.username,
        password: smtp.password,
        fromEmail: smtp.fromEmail,
        fromName: smtp.fromName ?? "MittArv HRMS",
      },
    });

    await tx.setupState.upsert({
      where: { id: 1 },
      update: { completed: true, completedAt: new Date() },
      create: { id: 1, completed: true, completedAt: new Date() },
    });

    return created;
  });

  try {
    await sendMail(user.email, "superadminWelcome", {
      firstName: user.firstName,
      appUrl: env.appUrl,
    });

    await sendMail(user.email, "smtpTest", {
      fromEmail: smtp.fromEmail,
    });
  } catch (error) {
    console.error("[mail] setup mail failed", error);
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: true,
  });

  res.status(201).json({
    success: true,
    message: "Superadmin setup is complete.",
    data: {
      token,
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        isPlatformSuperadmin: true,
        colorScheme: user.colorScheme,
        memberships: [],
      },
    },
  });
});

export default setupRouter;
