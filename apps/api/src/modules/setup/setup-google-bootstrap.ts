export const unauthenticatedGoogleBootstrapBlocked = (input: {
  completed: boolean | null | undefined;
  ownerEmail: string | null | undefined;
  googleConfigured: boolean;
}): { ok: true } | { ok: false; status: 409; message: string } => {
  if (input.completed) {
    return {
      ok: false,
      status: 409,
      message: "Setup is already complete.",
    };
  }
  if (input.ownerEmail?.trim() && input.googleConfigured) {
    return {
      ok: false,
      status: 409,
      message:
        "Google sign-in is already saved. Continue with the named Google account to create the organization superadmin.",
    };
  }
  return { ok: true };
};
