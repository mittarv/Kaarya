import type { NextFunction, Response } from "express";
import { prisma } from "../lib/prisma.js";
import { HRMS_MODULES } from "../modules/registry.js";
import type { AuthedRequest } from "./auth.js";

/**
 * Refuse requests for a product module the organization has switched off. Must
 * run after a membership guard, which sets `req.organizationId`. A missing row
 * falls back to the module's catalog default (rows are backfilled lazily).
 */
export const requireModuleEnabled =
  (moduleId: string) => async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const row = await prisma.organizationModule.findUnique({
      where: { organizationId_moduleId: { organizationId: req.organizationId!, moduleId } },
      select: { enabled: true },
    });
    const catalog = HRMS_MODULES.find((module) => module.id === moduleId);
    const enabled = row ? row.enabled : Boolean(catalog?.core || catalog?.defaultEnabled);
    if (!enabled) {
      res.status(403).json({
        success: false,
        message: `${catalog?.name ?? "This module"} is turned off for this organization.`,
      });
      return;
    }
    next();
  };
