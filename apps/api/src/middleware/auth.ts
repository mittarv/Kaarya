import type { NextFunction, Request, Response } from "express";
import { verifyAuthToken, type PlatformEntityAccessClaim } from "../lib/jwt.js";
import { ALL_PERMISSIONS, type Permission } from "../lib/permissions.js";
import {
  ALL_INSTANCE_PANELS,
  canEnterEntityAsSuperadmin,
  hasInstancePanel,
  panelsForStaff,
  type InstancePanelId,
} from "../lib/instance-panels.js";
import { prisma } from "../lib/prisma.js";
import { organizationStatusMessage } from "../lib/org-status.js";
import {
  DEACTIVATED_EMPLOYMENT_STATUS,
  MEMBERSHIP_ENDED_CODE,
  membershipEndedMessage,
} from "../lib/employee-offboard.js";
import { permissionsForRole } from "../modules/employees/provision.js";

export type AuthedRequest = Request & {
  user?: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    isPlatformSuperadmin: boolean;
    isInstanceOwner: boolean;
    instancePanels: InstancePanelId[];
    colorScheme: unknown;
    /** Set while Organization Superadmin is acting inside an entity. */
    auditAsOrganizationSuperadmin?: boolean;
    /** Set while someone signed in as an employee holds Organization Superadmin powers. */
    auditWithOrganizationSuperadminPowers?: boolean;
  };
  organizationId?: string;
  membershipId?: string;
  membershipRole?: string;
  permissions?: Permission[];
  /** Claim from the session JWT (may be inactive until org header matches). */
  platformEntityAccess?: PlatformEntityAccessClaim | null;
  /** True after attachMembership accepts platform entity access for this request. */
  platformEntityAccessActive?: boolean;
};

/** Tells the apps to drop the stored session and show the sign-in screen. */
export const SESSION_EXPIRED_CODE = "session_expired";

const sessionExpired = (res: Response, message = "Session expired. Sign in again.") => {
  res.status(401).json({ success: false, code: SESSION_EXPIRED_CODE, message });
};

export const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
  const header = req.headers.authorization;
  const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
  if (!token) {
    res.status(401).json({ success: false, message: "Sign in required." });
    return;
  }

  let payload: ReturnType<typeof verifyAuthToken>;
  try {
    payload = verifyAuthToken(token);
  } catch {
    sessionExpired(res);
    return;
  }
  // Database errors are not an expired session: let them reach the error handler (500),
  // so a brief outage does not sign everyone out.
  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) {
    sessionExpired(res, "Account not found.");
    return;
  }
  if (payload.tokenVersion !== user.tokenVersion) {
    sessionExpired(res);
    return;
  }

  const staff = user.isPlatformSuperadmin
    ? await prisma.instanceStaff.findUnique({
        where: { userId: user.id },
        include: { panels: true },
      })
    : null;
  const isInstanceOwner = Boolean(staff?.isOwner) || (user.isPlatformSuperadmin && !staff);
  const instancePanels = staff
    ? panelsForStaff(staff)
    : user.isPlatformSuperadmin
      ? [...ALL_INSTANCE_PANELS]
      : [];

  req.platformEntityAccess = payload.platformEntityAccess ?? null;
  req.platformEntityAccessActive = false;
  req.user = {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    isInstanceOwner,
    instancePanels,
    colorScheme: user.colorScheme,
  };
  next();
};

export const requireSuperadmin = (req: AuthedRequest, res: Response, next: NextFunction) => {
  if (!req.user?.isPlatformSuperadmin) {
    res.status(403).json({ success: false, message: "Superadmin access required." });
    return;
  }
  next();
};

export const requireEntityEnterAccess = (req: AuthedRequest, res: Response, next: NextFunction) => {
  if (!req.user?.isPlatformSuperadmin || !canEnterEntityAsSuperadmin(req.user)) {
    res.status(403).json({
      success: false,
      message: "Opening an entity directly needs Access & Permissions.",
    });
    return;
  }
  next();
};

export const requireInstancePanel =
  (panel: InstancePanelId) => (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user?.isPlatformSuperadmin) {
      res.status(403).json({ success: false, message: "Superadmin access required." });
      return;
    }
    if (!hasInstancePanel(req.user, panel)) {
      res.status(403).json({ success: false, message: "You do not have access to this panel." });
      return;
    }
    next();
  };

const attachPlatformEntityAccess = async (
  req: AuthedRequest,
  res: Response,
  organizationId: string,
) => {
  if (!req.user?.isPlatformSuperadmin || !canEnterEntityAsSuperadmin(req.user)) {
    return null;
  }
  const entered = req.platformEntityAccess?.organizationId === organizationId;

  const existing = await prisma.membership.findUnique({
    where: {
      userId_organizationId: {
        userId: req.user.id,
        organizationId,
      },
    },
  });
  const usable =
    existing && existing.employmentStatus !== DEACTIVATED_EMPLOYMENT_STATUS ? existing : null;
  // Someone who may enter any entity with full powers keeps them when signing in as its employee.
  if (!entered && !usable) {
    return null;
  }

  const organization = await prisma.organization.findUnique({ where: { id: organizationId } });
  if (!organization) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return null;
  }
  const blockedMessage = organizationStatusMessage(organization.status);
  if (blockedMessage) {
    res.status(403).json({
      success: false,
      code: "organization_stopped",
      message: blockedMessage,
    });
    return null;
  }

  req.organizationId = organizationId;
  req.membershipId = usable?.id;
  req.membershipRole = "org_admin";
  req.permissions = [...ALL_PERMISSIONS];
  req.platformEntityAccessActive = true;
  req.user = entered
    ? { ...req.user, auditAsOrganizationSuperadmin: true }
    : { ...req.user, auditWithOrganizationSuperadminPowers: true };

  if (usable) {
    return { ...usable, organization };
  }

  return {
    id: "",
    roleSlug: "org_admin" as const,
    isEmployed: false,
    profileComplete: true,
    organizationId,
    organization,
  };
};

const attachMembership = async (req: AuthedRequest, res: Response) => {
  const organizationId =
    [req.header("x-organization-id"), req.params.organizationId]
      .flat()
      .find((value): value is string => typeof value === "string" && value.trim().length > 0)
      ?.trim() ?? "";
  if (!organizationId) {
    res.status(400).json({ success: false, message: "Entity is required." });
    return null;
  }
  if (!req.user) {
    res.status(401).json({ success: false, message: "Sign in required." });
    return null;
  }

  const platformAccess = await attachPlatformEntityAccess(req, res, organizationId);
  if (platformAccess) {
    return platformAccess;
  }
  // attachPlatformEntityAccess may have already written an error response.
  if (res.headersSent) {
    return null;
  }

  const membership = await prisma.membership.findUnique({
    where: {
      userId_organizationId: {
        userId: req.user.id,
        organizationId,
      },
    },
    include: { organization: true },
  });

  if (!membership) {
    res.status(403).json({ success: false, message: "You do not have access to this entity." });
    return null;
  }

  const blockedMessage = organizationStatusMessage(membership.organization.status);
  if (blockedMessage) {
    res.status(403).json({
      success: false,
      code: "organization_stopped",
      message: blockedMessage,
    });
    return null;
  }

  if (membership.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) {
    res.status(403).json({
      success: false,
      code: MEMBERSHIP_ENDED_CODE,
      message: membershipEndedMessage(membership.organization.name, membership.lastWorkingDay),
    });
    return null;
  }

  req.organizationId = organizationId;
  req.membershipId = membership.id;
  req.membershipRole = membership.roleSlug;
  req.permissions = await permissionsForRole(organizationId, {
    roleSlug: membership.roleSlug,
    designationId: membership.designationId,
  });
  req.platformEntityAccessActive = false;

  return membership;
};

export const requireOrgMember = async (req: AuthedRequest, res: Response, next: NextFunction) => {
  const membership = await attachMembership(req, res);
  if (!membership) return;
  next();
};

export const requireOrgRole =
  (...roles: string[]) =>
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const membership = await attachMembership(req, res);
    if (!membership) return;
    if (!roles.includes(membership.roleSlug)) {
      res.status(403).json({ success: false, message: "You do not have access to this entity." });
      return;
    }
    next();
  };

export const requirePermission =
  (...needed: Permission[]) =>
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const membership = await attachMembership(req, res);
    if (!membership) return;
    const granted = new Set(req.permissions);
    if (needed.every((permission) => granted.has(permission))) {
      next();
      return;
    }
    res.status(403).json({ success: false, message: "You do not have permission for this." });
  };

export const requireAnyPermission =
  (...needed: Permission[]) =>
  async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const membership = await attachMembership(req, res);
    if (!membership) return;
    const granted = new Set(req.permissions);
    if (needed.some((permission) => granted.has(permission))) {
      next();
      return;
    }
    res.status(403).json({ success: false, message: "You do not have permission for this." });
  };
