import type { RequestHandler } from "express";
import { hasPermission } from "../lib/context.js";
import { forbidden, unauthorized } from "../lib/errors.js";

/**
 * The only way a route should express authorization.
 *
 * Guarding on permission keys rather than role names is what lets customers
 * define their own roles later without touching a single route handler.
 */
export function requirePermission(...required: readonly string[]): RequestHandler {
  return (req, _res, next) => {
    const auth = req.auth;
    if (!auth) {
      next(unauthorized());
      return;
    }
    if (!required.every((key) => hasPermission(auth, key))) {
      next(forbidden());
      return;
    }
    next();
  };
}

/**
 * Guards instance-scoped routes only.
 *
 * Being an instance admin deliberately does not confer organization
 * permissions: whoever administers the server should not automatically be able
 * to read every employee's record. Keeping the two paths separate is far easier
 * now than untangling them later.
 */
export const requireInstanceAdmin: RequestHandler = (req, _res, next) => {
  const auth = req.auth;
  if (!auth) {
    next(unauthorized());
    return;
  }
  if (!auth.isInstanceAdmin) {
    next(forbidden());
    return;
  }
  next();
};
