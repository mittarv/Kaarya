export const resolveFirstRunGoogleClaim = (input: {
  ownerEmail: string | null | undefined;
  googleEmail: string;
  existingAccount: boolean;
}): { ok: true } | { ok: false; status: 400 | 403; message: string } => {
  const intended = input.ownerEmail?.toLowerCase().trim();
  if (!intended) {
    return {
      ok: false,
      status: 400,
      message: "Set the organization superadmin email before continuing with Google.",
    };
  }
  if (input.googleEmail !== intended) {
    return {
      ok: false,
      status: 403,
      message: `Sign in with ${intended}. Google returned ${input.googleEmail}.`,
    };
  }
  if (input.existingAccount) {
    return {
      ok: false,
      status: 403,
      message: "That Google account already exists and cannot claim this install.",
    };
  }
  return { ok: true };
};
