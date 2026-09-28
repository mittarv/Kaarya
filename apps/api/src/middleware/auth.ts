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

export const requireAuth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token) {
      res.status(401).json({ success: false, message: "Sign in required." });
      return;
    }

    const payload = verifyAuthToken(token);
    const user = await prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user) {
      res.status(401).json({ success: false, message: "Account not found." });
      return;
    }
    if (payload.tokenVersion !== user.tokenVersion) {
      res.status(401).json({ success: false, message: "Session expired. Sign in again." });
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
  } catch {
    res.status(401).json({ success: false, message: "Session expired. Sign in again." });
  }
};

export const requireSuperadmin = (req: AuthedRequest, res: Response, next: NextFunction) => {
  if (!req.user?.isPlatformSuperadmin) {
    res.status(403).json({ success: false, message: "Superadmin access required." });
    return;
  }
  next();
};

export const requireInstanceOwner = (req: AuthedRequest, res: Response, next: NextFunction) => {
  if (!req.user?.isInstanceOwner) {
    res.status(403).json({
      success: false,
      message: "Only the organization superadmin can manage platform staff.",
    });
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

const isOnboardingRoute = (req: Request) => {
  const path = req.originalUrl.split("?")[0] || "";
  const key = `${req.method.toUpperCase()} ${path}`;
  if (key === "POST /api/org/profile/logo") {
    return true;
  }
  if (/^POST \/api\/org\/companies\/[^/]+\/logo$/.test(key)) {
    return true;
  }
  return (
    key === "GET /api/org/workspace" ||
    key === "PATCH /api/org/profile" ||
    key === "GET /api/org/me/profile" ||
    key === "PATCH /api/org/me/profile" ||
    key === "POST /api/org/me/profile/avatar" ||
    key === "DELETE /api/org/me/profile/avatar" ||
    key === "POST /api/org/me/profile/reveal-field" ||
    key === "GET /api/org/me/profile/documents"
  );
};

const attachPlatformEntityAccess = async (
  req: AuthedRequest,
  res: Response,
  organizationId: string,
) => {
  if (!req.user?.isPlatformSuperadmin || !canEnterEntityAsSuperadmin(req.user)) {
    return null;
  }
  if (req.platformEntityAccess?.organizationId !== organizationId) {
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
  req.membershipId = undefined;
  req.membershipRole = "org_admin";
  req.permissions = [...ALL_PERMISSIONS];
  req.platformEntityAccessActive = true;
  req.user = { ...req.user, auditAsOrganizationSuperadmin: true };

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

  req.organizationId = organizationId;
  req.membershipId = membership.id;
  req.membershipRole = membership.roleSlug;
  req.permissions = await permissionsForRole(organizationId, {
    roleSlug: membership.roleSlug,
    designationId: membership.designationId,
  });
  req.platformEntityAccessActive = false;

  if (
    membership.roleSlug !== "org_admin" &&
    membership.isEmployed !== false &&
    !membership.profileComplete &&
    !isOnboardingRoute(req)
  ) {
    res.status(403).json({
      success: false,
      code: "profile_required",
      message: "Complete your personal details before using Karya.",
    });
    return null;
  }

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
