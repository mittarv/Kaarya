import { authenticate } from "mailauth";

export type LeaveEmailAuthContext = {
  ip: string;
  helo?: string;
  sender?: string;
  mta?: string;
};

export type LeaveEmailAuthResult = {
  ok: boolean;
  temporaryError?: boolean;
};

/**
 * Verify email sender authentication via DMARC or an aligned DKIM pass.
 * When `smtpContext` is omitted (IMAP polling), SPF is excluded because no connecting MTA IP exists.
 */
export const verifyLeaveEmailAuth = async (
  source: Buffer,
  smtpContext?: LeaveEmailAuthContext,
): Promise<LeaveEmailAuthResult> => {
  const result = await authenticate(source, {
    ...smtpContext,
    disableBimi: true,
  });

  const dmarcResult = result.dmarc ? result.dmarc.status.result : "";
  const spfResult = result.spf ? result.spf.status.result : "";
  const dkimTemperror = result.dkim.results.some((signature) =>
    ["temperror", "temperr"].includes(signature.status.result),
  );
  if (
    ["temperror", "temperr"].includes(dmarcResult) ||
    (smtpContext && ["temperror", "temperr"].includes(spfResult)) ||
    dkimTemperror
  ) {
    return { ok: false, temporaryError: true };
  }

  const dmarcPassed = Boolean(result.dmarc && result.dmarc.status.result === "pass");
  const dkimAlignedPassed = result.dkim.results.some(
    (signature) => signature.status.result === "pass" && Boolean(signature.status.aligned),
  );
  return { ok: dmarcPassed || dkimAlignedPassed };
};
