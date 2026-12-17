import { authenticate } from "mailauth";

export type LeaveEmailAuthResult = {
  ok: boolean;
  temporaryError?: boolean;
};

/**
 * Verify email sender authentication via DMARC or an aligned DKIM pass for IMAP polling.
 * SPF is excluded because IMAP reads already-delivered messages without a connecting MTA IP.
 */
export const verifyLeaveEmailAuth = async (source: Buffer): Promise<LeaveEmailAuthResult> => {
  const result = await authenticate(source, {
    disableBimi: true,
  });

  const dmarcResult = result.dmarc ? result.dmarc.status.result : "";
  const dkimTemperror = result.dkim.results.some((signature) =>
    ["temperror", "temperr"].includes(signature.status.result),
  );
  if (["temperror", "temperr"].includes(dmarcResult) || dkimTemperror) {
    return { ok: false, temporaryError: true };
  }

  const dmarcPassed = Boolean(result.dmarc && result.dmarc.status.result === "pass");
  const dkimAlignedPassed = result.dkim.results.some(
    (signature) => signature.status.result === "pass" && Boolean(signature.status.aligned),
  );
  return { ok: dmarcPassed || dkimAlignedPassed };
};
