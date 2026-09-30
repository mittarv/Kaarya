import type { NextFunction, Response } from "express";
import type { AuthedRequest } from "../middleware/auth.js";

/** Shared with Access recommendations so the copy matches the write rejection. */
export const ENTITY_STRUCTURE_WRITE_MESSAGE =
  "Structure changes are made in the organization superadmin and applied to every entity.";

/**
 * Entity catalogs (departments, job titles, levels, types, and centers) are
 * replicas of the organization superadmin. Reads stay open. Job-title access
 * editing uses roles.manage and is not this guard.
 */
export const rejectEntityStructureWrite = (
  _req: AuthedRequest,
  res: Response,
  _next: NextFunction,
) => {
  res.status(403).json({
    success: false,
    message: ENTITY_STRUCTURE_WRITE_MESSAGE,
  });
};
