import type { Organization } from "../generated/prisma/client.js";

export type AuthModeInput = {
  passwordLoginEnabled: boolean;
  googleLoginEnabled: boolean;
  googleClientId?: string;
  googleClientSecret?: string;
};

export const validateAuthMode = (
  input: AuthModeInput,
  options?: { existingSecret?: boolean; instanceGoogleConfigured?: boolean },
) => {
  if (!input.passwordLoginEnabled) {
    return "Email and password sign-in is required.";
  }
  // if (!input.passwordLoginEnabled && !input.googleLoginEnabled) {
  //   return "Turn on email & password, Google, or both.";
  // }
  if (input.googleLoginEnabled && !options?.instanceGoogleConfigured) {
    if (!input.googleClientId?.trim()) {
      return "Google Client ID is required when Google sign-in is on.";
    }
    if (!input.googleClientSecret?.trim() && !options?.existingSecret) {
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
  instanceGoogleConfigured = false,
) => ({
  passwordLoginEnabled: org.passwordLoginEnabled,
  googleLoginEnabled: org.googleLoginEnabled,
  googleClientId: org.googleLoginEnabled ? org.googleClientId : null,
  googleConfigured:
    Boolean(org.googleClientId && org.googleClientSecret) || instanceGoogleConfigured,
});
