import type { NextFunction, Response } from "express";
import type { AuthedRequest } from "../middleware/auth.js";

export const STRUCTURE_MANAGED_MESSAGE =
  "Entity structure is managed in Superadmin and applied to every entity.";

export const rejectEntityStructureWrite = (
  _req: AuthedRequest,
  res: Response,
  _next: NextFunction,
) => {
  res.status(403).json({ success: false, message: STRUCTURE_MANAGED_MESSAGE });
};
