import { env } from "../../config/env.js";
import { ANNOUNCEMENT_ILLUSTRATION_CID } from "./announcement-art.js";
import { KAARYA_MARK_CID } from "./kaarya-mark.js";
import { LEAVE_RECORDED_ILLUSTRATION_CID } from "./leave-recorded-art.js";
import { LEAVE_REJECTED_ILLUSTRATION_CID } from "./leave-rejected-art.js";
import { POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_CID } from "./policy-acknowledgement-art.js";
import { SIGN_IN_CODE_ILLUSTRATION_CID } from "./sign-in-code-art.js";
import { LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID } from "./leave-request-submitted-art.js";
import { PROFILE_CHANGE_REQUEST_ILLUSTRATION_CID } from "./profile-change-request-art.js";
import { SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID } from "./service-request-submitted-art.js";

const EMAIL_ASSET_VERSION = "v1";

/**
 * Returns a public HTTPS base URL for email assets, or null when only local/non-HTTPS
 * URLs are configured so local dev safely falls back to CID inline attachments.
 */
export const publicEmailAssetBaseUrl = (overrideBaseUrl?: string | null): string | null => {
  const candidate = (overrideBaseUrl ?? process.env.EMAIL_ASSET_BASE_URL ?? env.appUrl ?? "").trim();
  if (!candidate) return null;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:") return null;
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return null;
    return parsed.origin + parsed.pathname.replace(/\/$/, "");
  } catch {
    return null;
  }
};

export const emailAssetUrl = (filename: string, overrideBaseUrl?: string | null): string | null => {
  const base = publicEmailAssetBaseUrl(overrideBaseUrl);
  if (!base) return null;
  return `${base}/brand/email/${EMAIL_ASSET_VERSION}/${filename}`;
};

export const resolveAnnouncementAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("team-announcement.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(illustrationUrl && kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${ANNOUNCEMENT_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolveLeaveRecordedAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("leave-recorded.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${LEAVE_RECORDED_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolveLeaveRejectedAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("leave-rejected.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${LEAVE_REJECTED_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolvePolicyAcknowledgementAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("policy-acknowledgement.png", overrideBaseUrl);
  const mobileIllustrationUrl = emailAssetUrl("team-announcement.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_CID}`,
    mobileIllustrationSrc: mobileIllustrationUrl ?? `cid:${ANNOUNCEMENT_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolveSignInCodeAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("sign-in-code.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${SIGN_IN_CODE_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolveLeaveRequestSubmittedAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("leave-request-submitted.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolveProfileChangeRequestAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("profile-change-request.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${PROFILE_CHANGE_REQUEST_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolveCompOffSubmittedAssetSources = (overrideBaseUrl?: string | null) =>
  resolveLeaveRequestSubmittedAssetSources(overrideBaseUrl);

export const resolveServiceRequestSubmittedAssetSources = (overrideBaseUrl?: string | null) => {
  const illustrationUrl = emailAssetUrl("service-request-submitted.png", overrideBaseUrl);
  const kaaryaLogoUrl = emailAssetUrl("kaarya-logo.png", overrideBaseUrl);
  const useHosted = Boolean(kaaryaLogoUrl);
  return {
    useHosted,
    illustrationSrc: illustrationUrl ?? `cid:${SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID}`,
    kaaryaLogoSrc: kaaryaLogoUrl ?? `cid:${KAARYA_MARK_CID}`,
  };
};

export const resolveCompOffApprovedAssetSources = (overrideBaseUrl?: string | null) =>
  resolveLeaveRecordedAssetSources(overrideBaseUrl);

export const resolveCompOffRejectedAssetSources = (overrideBaseUrl?: string | null) =>
  resolveLeaveRejectedAssetSources(overrideBaseUrl);

export const resolveServiceRequestApprovedAssetSources = (overrideBaseUrl?: string | null) =>
  resolveLeaveRecordedAssetSources(overrideBaseUrl);

export const resolveServiceRequestWithdrawnAssetSources = (overrideBaseUrl?: string | null) =>
  resolveServiceRequestSubmittedAssetSources(overrideBaseUrl);

export const resolveServiceRequestRejectedAssetSources = (overrideBaseUrl?: string | null) =>
  resolveLeaveRejectedAssetSources(overrideBaseUrl);
