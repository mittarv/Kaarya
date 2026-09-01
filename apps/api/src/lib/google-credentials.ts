import type { Organization } from "../generated/prisma/client.js";
import { getGoogleOAuthConfig } from "./google-oauth-config.js";

type GoogleCredentials = {
  clientId: string;
  clientSecretCipher: string;
};

export const resolveGoogleCredentials = async (
  org: Pick<Organization, "googleClientId" | "googleClientSecret">,
): Promise<GoogleCredentials | null> => {
  if (org.googleClientId && org.googleClientSecret) {
    return {
      clientId: org.googleClientId,
      clientSecretCipher: org.googleClientSecret,
    };
  }

  const instance = await getGoogleOAuthConfig();
  if (!instance) {
    return null;
  }

  return {
    clientId: instance.clientId,
    clientSecretCipher: instance.clientSecret,
  };
};
