import type { Organization } from "../generated/prisma/client.js";

export type AuthModeInput = {
  passwordLoginEnabled: boolean;
  googleLoginEnabled: boolean;
  googleClientId?: string;
  googleClientSecret?: string;
};

export const validateAuthMode = (input: AuthModeInput, existingSecret = false) => {
  if (!input.passwordLoginEnabled && !input.googleLoginEnabled) {
    return "Turn on email & password, Google, or both.";
  }
  if (input.googleLoginEnabled) {
    if (!input.googleClientId?.trim()) {
      return "Google Client ID is required when Google sign-in is on.";
    }
    if (!input.googleClientSecret?.trim() && !existingSecret) {
      return "Google Client Secret is required when Google sign-in is on.";
    }
  }
  return null;
};

export const publicOrgAuth = (
  org: Pick<
    Organization,
    "passwordLoginEnabled" | "googleLoginEnabled" | "googleClientId" | "googleClientSecret"
  >,
) => ({
  passwordLoginEnabled: org.passwordLoginEnabled,
  googleLoginEnabled: org.googleLoginEnabled,
  googleClientId: org.googleLoginEnabled ? org.googleClientId : null,
  googleConfigured: Boolean(org.googleClientId && org.googleClientSecret),
});
