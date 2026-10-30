import type { NextFunction, Response } from "express";
import { prisma } from "../lib/prisma.js";
import { HRMS_MODULES } from "../modules/registry.js";
import type { AuthedRequest } from "./auth.js";

/** A missing row falls back to the module's catalog default (rows are backfilled lazily). */
export const moduleEnabled = async (organizationId: string, moduleId: string) => {
  const targetIds =
    moduleId === "attendance" || moduleId === "leave" || moduleId === "time_leave"
      ? ["time_leave", "attendance", "leave"]
      : [moduleId];

  const rows = await prisma.organizationModule.findMany({
    where: {
      organizationId,
      moduleId: { in: targetIds },
    },
    select: { moduleId: true, enabled: true },
  });

  const rowMap = new Map(rows.map((r) => [r.moduleId, r.enabled]));

  // If a legacy row was explicitly disabled, do not let time_leave force it on
  if (moduleId === "leave" && rowMap.has("leave") && !rowMap.get("leave")) {
    return false;
  }
  if (moduleId === "attendance" && rowMap.has("attendance") && !rowMap.get("attendance")) {
    return false;
  }

  if (rowMap.has("time_leave")) {
    return Boolean(rowMap.get("time_leave"));
  }
  for (const id of targetIds) {
    if (rowMap.has(id)) {
      return Boolean(rowMap.get(id));
    }
  }

  const catalog = HRMS_MODULES.find((module) => module.id === moduleId);
  if (!catalog && (moduleId === "leave" || moduleId === "attendance")) {
    const timeLeave = HRMS_MODULES.find((m) => m.id === "time_leave");
    return Boolean(timeLeave?.core || timeLeave?.defaultEnabled);
  }
  return Boolean(catalog?.core || catalog?.defaultEnabled);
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

/**
 * Refuse requests if NONE of the specified product modules are enabled. Must
 * run after a membership guard, which sets `req.organizationId`.
 */
export const requireAnyModuleEnabled =
  (...moduleIds: string[]) =>
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    for (const id of moduleIds) {
      if (await moduleEnabled(req.organizationId!, id)) {
        next();
        return;
      }
    }
    const names = moduleIds
      .map((id) => HRMS_MODULES.find((m) => m.id === id)?.name ?? id)
      .join(" or ");
    res.status(403).json({
      success: false,
      message: `${names} is turned off for this organization.`,
    });
  };
