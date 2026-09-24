import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export type PlatformEntityAccessClaim = {
  organizationId: string;
};

export type AuthTokenPayload = {
  sub: string;
  email: string;
  isPlatformSuperadmin: boolean;
  tokenVersion: number;
  /** Present when Organization Superadmin entered an entity from the platform panel. */
  platformEntityAccess?: PlatformEntityAccessClaim;
};

export type PlatformEnterTokenPayload = {
  purpose: "platform_enter";
  sub: string;
  email: string;
  organizationId: string;
  tokenVersion: number;
};

export const signAuthToken = (payload: AuthTokenPayload) =>
  jwt.sign(payload, env.jwtSecret, { expiresIn: "7d" });

export const verifyAuthToken = (token: string) =>
  jwt.verify(token, env.jwtSecret) as AuthTokenPayload;

export const signPlatformEnterToken = (payload: Omit<PlatformEnterTokenPayload, "purpose">) =>
  jwt.sign({ ...payload, purpose: "platform_enter" as const }, env.jwtSecret, {
    expiresIn: "2m",
  });

export const verifyPlatformEnterToken = (token: string): PlatformEnterTokenPayload => {
  const payload = jwt.verify(token, env.jwtSecret) as PlatformEnterTokenPayload;
  if (payload.purpose !== "platform_enter" || !payload.organizationId || !payload.sub) {
    throw new Error("Invalid platform enter token.");
  }
  return payload;
};
