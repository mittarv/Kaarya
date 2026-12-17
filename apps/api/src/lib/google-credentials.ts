import type { Organization } from "../generated/prisma/client.js";
import { decryptSecret } from "./crypto.js";
import { getGoogleOAuthConfig } from "./google-oauth-config.js";

const secretReadable = (cipher: string) => {
  try {
    return decryptSecret(cipher).length > 0;
  } catch {
    return false;
  }
};

type GoogleCredentials = {
  clientId: string;
  clientSecretCipher: string;
};

export const resolveGoogleCredentials = async (
  org: Pick<Organization, "googleClientId" | "googleClientSecret">,
): Promise<GoogleCredentials | null> => {
  if (org.googleClientId && org.googleClientSecret && secretReadable(org.googleClientSecret)) {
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
