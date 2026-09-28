import { env } from "../config/env.js";
import { decryptSecret } from "./crypto.js";
import { logger } from "./logger.js";
import { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

let warnedUndecryptable = false;

/** A secret saved by a server with a different JWT_SECRET cannot be used here. */
const canDecrypt = (cipher: string) => {
  try {
    decryptSecret(cipher);
    return true;
  } catch {
    if (!warnedUndecryptable) {
      warnedUndecryptable = true;
      logger.warn(
        "Stored Google OAuth client secret cannot be decrypted with this server's JWT_SECRET; " +
          "falling back to the Google auth relay. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to use your own client.",
      );
    }
    return false;
  }
};

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
  source: "environment" | "database";
};

export const getGoogleOAuthConfig = async (): Promise<GoogleOAuthConfig | null> => {
  if (env.google.clientId && env.google.clientSecret) {
    return {
      clientId: env.google.clientId,
      clientSecret: env.google.clientSecret,
      source: "environment",
    };
  }

  try {
    const stored = await prisma.googleOAuthSettings.findUnique({ where: { id: 1 } });
    if (!stored?.clientId || !stored.clientSecret || !canDecrypt(stored.clientSecret)) {
      return null;
    }
    return {
      clientId: stored.clientId,
      clientSecret: stored.clientSecret,
      source: "database",
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021") {
      return null;
    }
    throw error;
  }
};

export const isInstanceGoogleConfigured = async () => Boolean(await getGoogleOAuthConfig());

export const isInstanceGoogleFromEnvironment = () =>
  Boolean(env.google.clientId && env.google.clientSecret);
