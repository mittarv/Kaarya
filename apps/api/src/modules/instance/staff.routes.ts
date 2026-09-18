import { Router } from "express";
import { z } from "zod";
import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import type { Prisma } from "../../lib/prisma.js";
import { INSTANCE_PANELS, parseInstancePanels } from "../../lib/instance-panels.js";
import { hashPassword } from "../../lib/password.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireInstanceOwner,
  requireInstancePanel,
  requireSuperadmin,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { placeholderNameFromEmail } from "../identity/instance-google.js";
import { serializeUser } from "../identity/serialize-user.js";

const staffRouter = Router();
const uamGuards = [requireAuth, requireSuperadmin, requireInstancePanel("uam")] as const;
const uamWriteGuards = [requireAuth, requireSuperadmin, requireInstanceOwner] as const;
const STAFF_PASSWORD_MIN = 8;

const serializeStaff = (row: {
  id: string;
  isOwner: boolean;
  createdAt: Date;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    phone: string | null;
    avatarUrl?: string | null;
    emailVerified?: boolean;
    isPlatformSuperadmin: boolean;
    colorScheme: unknown;
  };
  panels: Array<{ panel: string }>;
}) => {
  const user = serializeUser({
    ...row.user,
    memberships: [],
    instanceStaff: row,
  });
  return {
    id: row.id,
    isOwner: row.isOwner,
    createdAt: row.createdAt,
    user: {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      instancePanels: user.instancePanels,
      isInstanceOwner: user.isInstanceOwner,
    },
  };
};

const loadStaff = () =>
  prisma.instanceStaff.findMany({
    include: {
      user: true,
      panels: true,
    },
    orderBy: [{ isOwner: "desc" }, { createdAt: "asc" }],
  });

staffRouter.get("/panels", requireAuth, requireSuperadmin, (_req, res) => {
  res.json({ success: true, data: INSTANCE_PANELS });
});

staffRouter.get("/", ...uamGuards, async (_req, res) => {
  const rows = await loadStaff();
  res.json({ success: true, data: rows.map(serializeStaff) });
});

staffRouter.post("/", ...uamWriteGuards, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      email: z.string().email(),
      password: z.string().min(STAFF_PASSWORD_MIN),
      firstName: z.string().optional(),
      lastName: z.string().optional(),
      panels: z.array(z.string()).min(1),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: `Enter an email, a password (at least ${STAFF_PASSWORD_MIN} characters), and choose at least one panel.`,
    });
    return;
  }
  const panels = parseInstancePanels(parsed.data.panels);
  if (!panels) {
    res.status(400).json({ success: false, message: "Choose at least one valid panel." });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const names = placeholderNameFromEmail(email);
  const firstName = parsed.data.firstName?.trim() || names.firstName;
  const lastName = parsed.data.lastName?.trim() || names.lastName;
  const passwordHash = await hashPassword(parsed.data.password);
  const instanceColorScheme = await getInstanceColorScheme();

  try {
    const created = await prisma.$transaction(async (tx) => {
      const existing = await tx.user.findUnique({
        where: { email },
        include: { instanceStaff: true },
      });
      if (existing?.instanceStaff) {
        return { conflict: true as const };
      }
      const user =
        existing ??
        (await tx.user.create({
          data: {
            email,
            passwordHash,
            firstName,
            lastName,
            isPlatformSuperadmin: true,
            colorScheme: instanceColorScheme as Prisma.InputJsonValue,
          },
        }));
      if (existing) {
        await tx.user.update({
          where: { id: existing.id },
          data: {
            isPlatformSuperadmin: true,
            passwordHash,
            firstName: existing.firstName || firstName,
            lastName: existing.lastName || lastName,
          },
        });
      }
      const staff = await tx.instanceStaff.create({
        data: {
          userId: user.id,
          isOwner: false,
          createdById: req.user!.id,
          panels: { create: panels.map((panel) => ({ panel })) },
        },
        include: { user: true, panels: true },
      });
      return { conflict: false as const, staff };
    });

    if (created.conflict) {
      res.status(409).json({
        success: false,
        message: "That account already has access to this organization admin.",
      });
      return;
    }
    res.status(201).json({
      success: true,
      message: `${email} can sign in at /superadmin with email and password.`,
      data: serializeStaff(created.staff),
    });
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error instanceof Error ? error.message : "Could not add that member.",
    });
  }
});

staffRouter.patch("/:id", ...uamWriteGuards, async (req, res) => {
  const panels = parseInstancePanels(req.body?.panels);
  if (!panels) {
    res.status(400).json({ success: false, message: "Choose at least one valid panel." });
    return;
  }
  const staff = await prisma.instanceStaff.findUnique({
    where: { id: String(req.params.id) },
    include: { user: true, panels: true },
  });
  if (!staff) {
    res.status(404).json({ success: false, message: "Member not found." });
    return;
  }
  if (staff.isOwner) {
    res.status(400).json({
      success: false,
      message: "The organization superadmin always has every panel.",
    });
    return;
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.instanceStaffPanel.deleteMany({ where: { staffId: staff.id } });
    await tx.instanceStaffPanel.createMany({
      data: panels.map((panel) => ({ staffId: staff.id, panel })),
    });
    return tx.instanceStaff.findUniqueOrThrow({
      where: { id: staff.id },
      include: { user: true, panels: true },
    });
  });

  res.json({ success: true, message: "Panel access updated.", data: serializeStaff(updated) });
});

staffRouter.delete("/:id", ...uamWriteGuards, async (req: AuthedRequest, res) => {
  const staff = await prisma.instanceStaff.findUnique({ where: { id: String(req.params.id) } });
  if (!staff) {
    res.status(404).json({ success: false, message: "Member not found." });
    return;
  }
  if (staff.isOwner) {
    res.status(400).json({
      success: false,
      message: "The organization superadmin cannot be removed.",
    });
    return;
  }
  if (staff.userId === req.user!.id) {
    res.status(400).json({ success: false, message: "You cannot remove your own access." });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await tx.instanceStaff.delete({ where: { id: staff.id } });
    const remaining = await tx.instanceStaff.findUnique({ where: { userId: staff.userId } });
    if (!remaining) {
      await tx.user.update({
        where: { id: staff.userId },
        data: { isPlatformSuperadmin: false },
      });
    }
  });

  res.json({ success: true, message: "Member access removed." });
});

export default staffRouter;
