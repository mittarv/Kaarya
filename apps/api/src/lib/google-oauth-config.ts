import { env } from "../config/env.js";
import { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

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
    if (!stored?.clientId || !stored.clientSecret) {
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
