import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

export type AuthTokenPayload = {
  sub: string;
  email: string;
  isPlatformSuperadmin: boolean;
  tokenVersion: number;
};

export const signAuthToken = (payload: AuthTokenPayload) =>
  jwt.sign(payload, env.jwtSecret, { expiresIn: "7d" });

export const verifyAuthToken = (token: string) =>
  jwt.verify(token, env.jwtSecret) as AuthTokenPayload;
