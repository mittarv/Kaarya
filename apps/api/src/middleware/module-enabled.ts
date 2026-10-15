import type { NextFunction, Response } from "express";
import { prisma } from "../lib/prisma.js";
import { HRMS_MODULES } from "../modules/registry.js";
import type { AuthedRequest } from "./auth.js";

/** A missing row falls back to the module's catalog default (rows are backfilled lazily). */
export const moduleEnabled = async (organizationId: string, moduleId: string) => {
  const row = await prisma.organizationModule.findUnique({
    where: { organizationId_moduleId: { organizationId, moduleId } },
    select: { enabled: true },
  });
  const catalog = HRMS_MODULES.find((module) => module.id === moduleId);
  return row ? row.enabled : Boolean(catalog?.core || catalog?.defaultEnabled);
};

/**
 * Refuse requests for a product module the organization has switched off. Must
 * run after a membership guard, which sets `req.organizationId`.
 */
export const requireModuleEnabled =
  (moduleId: string) => async (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!(await moduleEnabled(req.organizationId!, moduleId))) {
      const catalog = HRMS_MODULES.find((module) => module.id === moduleId);
      res.status(403).json({
        success: false,
        message: `${catalog?.name ?? "This module"} is turned off for this organization.`,
      });
      return;
    }
    next();
  };
