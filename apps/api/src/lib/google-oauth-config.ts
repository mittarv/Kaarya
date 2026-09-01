import { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

export type GoogleOAuthConfig = {
  clientId: string;
  clientSecret: string;
};

export const getGoogleOAuthConfig = async (): Promise<GoogleOAuthConfig | null> => {
  try {
    const stored = await prisma.googleOAuthSettings.findUnique({ where: { id: 1 } });
    if (!stored?.clientId || !stored.clientSecret) {
      return null;
    }
    return {
      clientId: stored.clientId,
      clientSecret: stored.clientSecret,
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021") {
      return null;
    }
    throw error;
  }
};

export const isInstanceGoogleConfigured = async () => Boolean(await getGoogleOAuthConfig());
