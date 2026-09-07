export const PASSWORD_RESET_TTL_MS = 30 * 60 * 1000;

export const PASSWORD_RESET_MESSAGES = {
  requestAccepted: "If an account exists for that email, we sent a password reset link.",
  invalidLink: "Reset link is invalid or expired.",
  rateLimited: "Too many password reset attempts. Please try again in a few minutes.",
  samePassword: "Choose a new password you have not used already.",
  success: "Password reset successfully.",
} as const;

export const passwordResetExpiry = (now = Date.now()) => new Date(now + PASSWORD_RESET_TTL_MS);

export const maskEmail = (email: string) => {
  const [local = "", domain = ""] = email.split("@");
  if (!domain) {
    return email;
  }
  if (local.length <= 2) {
    return `${local[0] ?? ""}*@${domain}`;
  }
  return `${local.slice(0, 2)}${"*".repeat(Math.max(1, local.length - 2))}@${domain}`;
};
