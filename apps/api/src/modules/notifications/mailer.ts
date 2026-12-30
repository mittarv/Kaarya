import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { env } from "../../config/env.js";
import { decryptSecret } from "../../lib/crypto.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import {
  ANNOUNCEMENT_ILLUSTRATION_CID,
  ANNOUNCEMENT_ILLUSTRATION_PNG,
} from "./announcement-art.js";
import {
  resolveAnnouncementAssetSources,
  resolveLeaveRecordedAssetSources,
  resolveLeaveRejectedAssetSources,
  resolvePolicyAcknowledgementAssetSources,
  resolveSignInCodeAssetSources,
  resolveLeaveRequestSubmittedAssetSources,
  resolveProfileChangeRequestAssetSources,
  resolveCompOffSubmittedAssetSources,
  resolveCompOffApprovedAssetSources,
  resolveCompOffRejectedAssetSources,
  resolveServiceRequestSubmittedAssetSources,
  resolveServiceRequestApprovedAssetSources,
  resolveServiceRequestRejectedAssetSources,
  resolveServiceRequestWithdrawnAssetSources,
} from "./email-assets.js";
import { KAARYA_MARK_CID, KAARYA_MARK_PNG } from "./kaarya-mark.js";
import {
  LEAVE_RECORDED_ILLUSTRATION_CID,
  LEAVE_RECORDED_ILLUSTRATION_PNG,
} from "./leave-recorded-art.js";
import {
  LEAVE_REJECTED_ILLUSTRATION_CID,
  LEAVE_REJECTED_ILLUSTRATION_PNG,
} from "./leave-rejected-art.js";
import {
  POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_CID,
  POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_PNG,
} from "./policy-acknowledgement-art.js";
import {
  SIGN_IN_CODE_ILLUSTRATION_CID,
  SIGN_IN_CODE_ILLUSTRATION_PNG,
} from "./sign-in-code-art.js";
import {
  LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID,
  LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_PNG,
} from "./leave-request-submitted-art.js";
import {
  PROFILE_CHANGE_REQUEST_ILLUSTRATION_CID,
  PROFILE_CHANGE_REQUEST_ILLUSTRATION_PNG,
} from "./profile-change-request-art.js";
import {
  SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID,
  SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_PNG,
} from "./service-request-submitted-art.js";
import { defaultMailBrand, resolveMailBrand, type MailBrand } from "./mail-brand.js";
import { smtpFromEnvironment } from "./smtp-from-env.js";
import {
  announcementMailContent,
  announcementMailLayout,
  isCardTemplate,
  mailLayout,
  mailTemplates,
  mailUi,
  renderOtpCodeBoxes,
  type CardTemplate,
} from "./templates.js";

type MailName = keyof typeof mailTemplates | CardTemplate;

const fromEnv = () =>
  smtpFromEnvironment({
    host: env.SMTP_HOST,
    port: env.smtp.port,
    user: env.smtp.user,
    pass: env.smtp.pass,
    fromEmail: env.smtp.fromEmail,
    fromName: env.smtp.fromName,
  });

export const SMTP_REQUIRED_MESSAGE =
  "Save SMTP on the Email panel before inviting entity users. Invites and one-time codes need mail.";

const SMTP_PASSWORD_AGAIN_MESSAGE =
  "The saved SMTP password can no longer be read. Enter the password again on the Email page.";

/** The page always saves a password with a username, so a blank one means it cannot be read. */
const needsPasswordAgain = (smtp: SmtpConfig) =>
  smtp.source === "database" && Boolean(smtp.username) && !smtp.password;

/** Null when mail can be sent. */
export const missingSmtpMessage = async () => {
  const smtp = await getSmtpConfig();
  if (!smtp) return SMTP_REQUIRED_MESSAGE;
  return needsPasswordAgain(smtp) ? SMTP_PASSWORD_AGAIN_MESSAGE : null;
};

/** Empty when it was saved under a different JWT_SECRET, so the Email page asks for it again. */
const readStoredPassword = (stored: string) => {
  try {
    return decryptSecret(stored);
  } catch {
    logger.warn(
      "Stored SMTP password cannot be decrypted with this server's JWT_SECRET; save it again on the Email page.",
    );
    return "";
  }
};

export const getSmtpConfig = async () => {
  const fromFile = fromEnv();
  if (fromFile) {
    return { ...fromFile, source: "environment" as const };
  }

  const stored = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
  if (stored) {
    return {
      host: stored.host,
      port: stored.port,
      username: stored.username,
      password: readStoredPassword(stored.password),
      fromEmail: stored.fromEmail,
      fromName: stored.fromName,
      source: "database" as const,
    };
  }

  return null;
};

type SmtpConfig = NonNullable<Awaited<ReturnType<typeof getSmtpConfig>>>;

export type Mailer = { config: SmtpConfig; transporter: Transporter };

let cachedMailer: { signature: string; mailer: Mailer } | null = null;

/** One pooled transport per SMTP configuration; rebuilt when the settings change. */
export const getMailer = async (): Promise<Mailer | null> => {
  const config = await getSmtpConfig();
  if (!config) {
    return null;
  }
  const signature = JSON.stringify([
    config.host,
    config.port,
    config.username,
    config.password,
    config.fromEmail,
    config.fromName,
  ]);
  if (cachedMailer?.signature === signature) {
    return cachedMailer.mailer;
  }
  cachedMailer?.mailer.transporter.close();
  const transporter = nodemailer.createTransport({
    pool: true,
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 10_000,
    auth:
      config.username && config.password
        ? { user: config.username, pass: config.password }
        : undefined,
  });
  cachedMailer = { signature, mailer: { config, transporter } };
  return cachedMailer.mailer;
};

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

export const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]!);

/** Subjects are plain text; only the HTML body sees escaped values. */
export const renderMail = (
  name: MailName,
  vars: Record<string, string>,
  brand: MailBrand = defaultMailBrand(),
  options: { assetBaseUrl?: string | null } = {},
) => {
  const escaped = Object.fromEntries(
    Object.entries(vars).map(([key, value]) => [key, escapeHtml(String(value ?? ""))]),
  );
  const ui = mailUi(brand);
  const logo = brand.logoUrl ? escapeHtml(brand.logoUrl) : null;
  if (isCardTemplate(name)) {
    const assets = CARD_ART[name].sources(options.assetBaseUrl);
    return {
      subject: vars.subject || vars.heading || "",
      html: announcementMailLayout(escapeHtml(brand.name), logo, {
        ...announcementMailContent(escaped),
        compactMobileHero: true,
        illustrationSrc: escapeHtml(assets.illustrationSrc),
        kaaryaLogoSrc: escapeHtml(assets.kaaryaLogoSrc),
      }),
      useHostedImages: assets.useHosted,
    };
  }
  if (
    name === "announcement" ||
    name === "leaveRecorded" ||
    name === "leaveRejected" ||
    name === "leaveWithdrawn" ||
    name === "policyAcknowledgement" ||
    name === "loginOtp" ||
    name === "leaveSubmitted" ||
    name === "profileChangeRequest" ||
    name === "compOffSubmitted" ||
    name === "compOffApproved" ||
    name === "compOffRejected" ||
    name === "serviceRequestSubmitted" ||
    name === "serviceRequestApproved" ||
    name === "serviceRequestRejected" ||
    name === "serviceRequestWithdrawn"
  ) {
    const assets =
      name === "leaveRecorded"
        ? resolveLeaveRecordedAssetSources(options.assetBaseUrl)
        : name === "leaveRejected" || name === "leaveWithdrawn"
          ? resolveLeaveRejectedAssetSources(options.assetBaseUrl)
          : name === "policyAcknowledgement"
            ? resolvePolicyAcknowledgementAssetSources(options.assetBaseUrl)
            : name === "loginOtp"
              ? resolveSignInCodeAssetSources(options.assetBaseUrl)
              : name === "leaveSubmitted"
                ? resolveLeaveRequestSubmittedAssetSources(options.assetBaseUrl)
                : name === "profileChangeRequest"
                  ? resolveProfileChangeRequestAssetSources(options.assetBaseUrl)
                  : name === "compOffSubmitted"
                    ? resolveCompOffSubmittedAssetSources(options.assetBaseUrl)
                    : name === "compOffApproved"
                      ? resolveCompOffApprovedAssetSources(options.assetBaseUrl)
                      : name === "compOffRejected"
                        ? resolveCompOffRejectedAssetSources(options.assetBaseUrl)
                        : name === "serviceRequestSubmitted"
                          ? resolveServiceRequestSubmittedAssetSources(options.assetBaseUrl)
                          : name === "serviceRequestApproved"
                            ? resolveServiceRequestApprovedAssetSources(options.assetBaseUrl)
                            : name === "serviceRequestRejected"
                              ? resolveServiceRequestRejectedAssetSources(options.assetBaseUrl)
                              : name === "serviceRequestWithdrawn"
                                ? resolveServiceRequestWithdrawnAssetSources(options.assetBaseUrl)
                                : resolveAnnouncementAssetSources(options.assetBaseUrl);
    const baseContent =
      name === "leaveRecorded"
        ? announcementMailContent({
            ...escaped,
            badge: escaped.badge || "LEAVE UPDATE",
            heading: escaped.heading || "Leave recorded successfully",
            description:
              escaped.description ||
              "Your leave request has been successfully recorded. View the details below.",
            ctaLabel: escaped.ctaLabel || "View leave",
            footnote:
              escaped.footnote || "This is an automated notification regarding your leave request.",
          })
        : name === "leaveRejected"
          ? announcementMailContent({
              ...escaped,
              badge: escaped.badge || "LEAVE UPDATE",
              heading: escaped.heading || "Leave request rejected",
              description:
                escaped.description ||
                "Your leave request has been reviewed and rejected. Please check the details below.",
              ctaLabel: escaped.ctaLabel || "View leave",
              footnote:
                escaped.footnote ||
                "This is an automated notification regarding your leave request.",
            })
          : name === "leaveWithdrawn"
            ? announcementMailContent({
                ...escaped,
                badge: escaped.badge || "LEAVE UPDATE",
                heading: escaped.heading || "Leave request withdrawn",
                description:
                  escaped.description ||
                  "A leave request has been withdrawn. View the details below.",
                ctaLabel: escaped.ctaLabel || "View leave",
                footnote:
                  escaped.footnote ||
                  "This is an automated notification regarding your leave request.",
              })
            : name === "policyAcknowledgement"
              ? announcementMailContent({
                  ...escaped,
                  badge: escaped.badge || "POLICY UPDATE",
                  mobileBadge: escaped.mobileBadge || "TEAM UPDATE",
                  heading: escaped.heading || "Acknowledge New Policy",
                  description:
                    escaped.description ||
                    (escaped.policyName
                      ? `${escaped.policyName} is waiting for your acknowledgement.`
                      : "A policy is waiting for your acknowledgement."),
                  mobileDescription:
                    escaped.mobileDescription ||
                    (escaped.policyVersion
                      ? `${escaped.policyVersion} waiting for your acknowledgement.`
                      : "Waiting for your acknowledgement."),
                  ctaLabel: escaped.ctaLabel || "Review Policy",
                  mobileCtaLabel: escaped.mobileCtaLabel || "View More Details",
                  footnote:
                    escaped.footnote ||
                    "This notification is a reminder to review and acknowledge the assigned policies.",
                  mobileFootnote:
                    escaped.mobileFootnote ||
                    "You&rsquo;re receiving this email because you&rsquo;re part of the announcement audience.",
                })
              : name === "loginOtp"
                ? {
                    ...announcementMailContent({
                      ...escaped,
                      badge: escaped.badge || "SIGN-IN VERIFICATION",
                      heading: escaped.heading || "Your sign-in code",
                      description:
                        escaped.description ||
                        `Use this code to sign in to ${escaped.orgName || escapeHtml(brand.name)}. It expires in ${escaped.expiresIn || "10 minutes"}.`,
                      ctaUrl: "",
                      footnote:
                        escaped.footnote ||
                        "If you did not request this code, you can ignore this email.",
                    }),
                    greeting: "",
                    customBodyHtml: renderOtpCodeBoxes(escaped.code || ""),
                  }
                : name === "leaveSubmitted"
                  ? {
                      ...announcementMailContent({
                        ...escaped,
                        badge: escaped.badge || "LEAVE UPDATE",
                        heading: escaped.heading || "New Leave Request Submitted",
                        description:
                          escaped.description ||
                          (escaped.employeeName
                            ? `${escaped.employeeName} has submitted a leave request for your approval.`
                            : "An employee has submitted a leave request for your approval."),
                        ctaLabel: escaped.ctaLabel || "Review request",
                        footnote:
                          escaped.footnote ||
                          "This is an automated notification to inform you of a pending employee leave request.",
                      }),
                      compactMobileHero: true,
                    }
                  : name === "profileChangeRequest"
                    ? {
                        ...announcementMailContent({
                          ...escaped,
                          badge: escaped.badge || "PROFILE UPDATE",
                          heading: escaped.heading || "Profile Change Request",
                          mobileHeading: escaped.mobileHeading || "Profile Changes Pending",
                          description:
                            escaped.description ||
                            (escaped.employeeName
                              ? `${escaped.employeeName} has requested an update to their profile details. Please review and approve the changes.`
                              : "An employee has requested an update to their profile details. Please review and approve the changes."),
                          mobileDescription:
                            escaped.mobileDescription ||
                            (escaped.employeeName
                              ? `${escaped.employeeName} has requested a change to their profile details. Your approval is required.`
                              : "An employee has requested a change to their profile details. Your approval is required."),
                          ctaLabel: escaped.ctaLabel || "Review request",
                          footnote:
                            escaped.footnote ||
                            "This notification has been sent to you for review and necessary action.",
                        }),
                        detailsRows: "",
                        compactMobileHero: true,
                      }
                    : name === "compOffSubmitted"
                      ? {
                          ...announcementMailContent({
                            ...escaped,
                            badge: escaped.badge || "LEAVE UPDATE",
                            heading: escaped.heading || "New Comp-Off Request Submitted",
                            description:
                              escaped.description ||
                              (escaped.employeeName
                                ? `${escaped.employeeName} has submitted a Compensatory off request for your approval.`
                                : "An employee has submitted a Compensatory off request for your approval."),
                            ctaLabel: escaped.ctaLabel || "Review request",
                            footnote:
                              escaped.footnote ||
                              "This notification has been sent to you for review and necessary action.",
                          }),
                          compactMobileHero: true,
                        }
                      : name === "serviceRequestSubmitted"
                        ? {
                            ...announcementMailContent({
                              ...escaped,
                              badge: escaped.badge || "SERVICE REQUEST",
                              heading: escaped.heading || "New service request submitted",
                              description:
                                escaped.description ||
                                (escaped.employeeName
                                  ? `${escaped.employeeName} has submitted a service request for your approval.`
                                  : "An employee has submitted a service request for your approval."),
                              ctaLabel: escaped.ctaLabel || "Review request",
                              footnote:
                                escaped.footnote ||
                                "This notification has been sent to you for review and necessary action.",
                            }),
                            compactMobileHero: true,
                          }
                        : name === "compOffApproved"
                          ? {
                              ...announcementMailContent({
                                ...escaped,
                                badge: escaped.badge || "LEAVE UPDATE",
                                heading: escaped.heading || "Comp-Off Request Approved",
                                description:
                                  escaped.description ||
                                  "Your Comp-Off request has been approved. View the details below.",
                                ctaLabel: escaped.ctaLabel || "View comp off",
                                footnote:
                                  escaped.footnote ||
                                  "This is an automated notification regarding your Comp-Off request.",
                              }),
                              compactMobileHero: true,
                            }
                          : name === "compOffRejected"
                            ? {
                                ...announcementMailContent({
                                  ...escaped,
                                  badge: escaped.badge || "LEAVE UPDATE",
                                  heading: escaped.heading || "Comp-Off Request Rejected",
                                  description:
                                    escaped.description ||
                                    "Your Comp-Off request has been reviewed and rejected. Please check the details below.",
                                  ctaLabel: escaped.ctaLabel || "View comp off",
                                  footnote:
                                    escaped.footnote ||
                                    "This is an automated notification regarding your Comp-Off request.",
                                }),
                                compactMobileHero: true,
                              }
                            : name === "serviceRequestApproved"
                              ? {
                                  ...announcementMailContent({
                                    ...escaped,
                                    badge: escaped.badge || "SERVICE REQUEST",
                                    heading: escaped.heading || "Service Request Approved",
                                    description:
                                      escaped.description ||
                                      (escaped.requestType
                                        ? `Your service request for ${escaped.requestType} has been approved.`
                                        : "Your service request has been approved."),
                                    ctaLabel: escaped.ctaLabel || "View request",
                                    footnote:
                                      escaped.footnote ||
                                      "This is an automated notification regarding your service request.",
                                  }),
                                  compactMobileHero: true,
                                }
                              : name === "serviceRequestRejected"
                                ? {
                                    ...announcementMailContent({
                                      ...escaped,
                                      badge: escaped.badge || "SERVICE REQUEST",
                                      heading: escaped.heading || "Service Request Rejected",
                                      description:
                                        escaped.description ||
                                        (escaped.requestType
                                          ? `Your service request for ${escaped.requestType} has been reviewed and rejected. Please check the details below.`
                                          : "Your service request has been reviewed and rejected. Please check the details below."),
                                      ctaLabel: escaped.ctaLabel || "View request",
                                      footnote:
                                        escaped.footnote ||
                                        "This is an automated notification regarding your service request.",
                                    }),
                                    compactMobileHero: true,
                                  }
                                : name === "serviceRequestWithdrawn"
                                  ? {
                                      ...announcementMailContent({
                                        ...escaped,
                                        badge: escaped.badge || "SERVICE REQUEST",
                                        heading: escaped.heading || "Service Request Withdrawn",
                                        description:
                                          escaped.description ||
                                          (escaped.employeeName && escaped.requestType
                                            ? `${escaped.employeeName} has withdrawn their service request for ${escaped.requestType}. No further action is required.`
                                            : "A service request has been withdrawn. No further action is required."),
                                        ctaLabel: escaped.ctaLabel || "View request",
                                        footnote:
                                          escaped.footnote ||
                                          "This is an automated notification regarding a withdrawn service request.",
                                      }),
                                      compactMobileHero: true,
                                    }
                                  : announcementMailContent(escaped);
    const content = {
      ...baseContent,
      illustrationSrc: escapeHtml(assets.illustrationSrc),
      ...("mobileIllustrationSrc" in assets && typeof assets.mobileIllustrationSrc === "string"
        ? { mobileIllustrationSrc: escapeHtml(assets.mobileIllustrationSrc) }
        : {}),
      kaaryaLogoSrc: escapeHtml(assets.kaaryaLogoSrc),
      neutralCard:
        name === "announcement" || name === "policyAcknowledgement" || name === "loginOtp",
    };
    return {
      subject:
        name === "leaveRecorded"
          ? vars.subject || "Leave recorded successfully"
          : name === "leaveRejected"
            ? vars.subject || "Leave request rejected"
            : name === "leaveWithdrawn"
              ? vars.subject || "Leave request withdrawn"
              : name === "policyAcknowledgement"
                ? vars.subject ||
                  (vars.policyName
                    ? `Please review and acknowledge: ${vars.policyName}`
                    : "Acknowledge New Policy")
                : name === "loginOtp"
                  ? vars.subject || `Your ${vars.orgName || brand.name} sign-in code`
                  : name === "leaveSubmitted"
                    ? vars.subject || "New Leave Request Submitted"
                    : name === "profileChangeRequest"
                      ? vars.subject || "Profile Change Request"
                      : name === "compOffSubmitted"
                        ? vars.subject || "New Comp-Off Request Submitted"
                        : name === "compOffApproved"
                          ? vars.subject || "Comp-Off Request Approved"
                          : name === "compOffRejected"
                            ? vars.subject || "Comp-Off Request Rejected"
                            : name === "serviceRequestSubmitted"
                              ? vars.subject || "New service request submitted"
                              : name === "serviceRequestApproved"
                                ? vars.subject || "Service Request Approved"
                                : name === "serviceRequestRejected"
                                  ? vars.subject || "Service Request Rejected"
                                  : name === "serviceRequestWithdrawn"
                                    ? vars.subject || "Service Request Withdrawn"
                                    : announcementMailContent(vars).subject,
      html: announcementMailLayout(escapeHtml(brand.name), logo, content),
      useHostedImages: assets.useHosted,
    };
  }
  const content = mailTemplates[name](escaped, ui);
  return {
    subject: mailTemplates[name](vars, ui).subject,
    html: mailLayout(brand, escapeHtml(brand.name), logo, content),
    useHostedImages: false,
  };
};

/** The layout footer references this by content id, so it renders without remote images. */
const brandAttachments = [
  {
    filename: "kaarya.png",
    content: KAARYA_MARK_PNG,
    contentType: "image/png",
    cid: KAARYA_MARK_CID,
    contentDisposition: "inline" as const,
  },
];

const announcementIllustrationAttachment = {
  filename: "team-announcement.png",
  content: ANNOUNCEMENT_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: ANNOUNCEMENT_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const leaveRecordedIllustrationAttachment = {
  filename: "leave-recorded.png",
  content: LEAVE_RECORDED_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: LEAVE_RECORDED_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const leaveRejectedIllustrationAttachment = {
  filename: "leave-rejected.png",
  content: LEAVE_REJECTED_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: LEAVE_REJECTED_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const policyAcknowledgementIllustrationAttachment = {
  filename: "policy-acknowledgement.png",
  content: POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: POLICY_ACKNOWLEDGEMENT_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const signInCodeIllustrationAttachment = {
  filename: "sign-in-code.png",
  content: SIGN_IN_CODE_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: SIGN_IN_CODE_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const leaveRequestSubmittedIllustrationAttachment = {
  filename: "leave-request-submitted.png",
  content: LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: LEAVE_REQUEST_SUBMITTED_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const profileChangeRequestIllustrationAttachment = {
  filename: "profile-change-request.png",
  content: PROFILE_CHANGE_REQUEST_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: PROFILE_CHANGE_REQUEST_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const serviceRequestSubmittedIllustrationAttachment = {
  filename: "service-request-submitted.png",
  content: SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_PNG,
  contentType: "image/png",
  cid: SERVICE_REQUEST_SUBMITTED_ILLUSTRATION_CID,
  contentDisposition: "inline" as const,
};

const CARD_ART = {
  requestPending: {
    sources: resolveProfileChangeRequestAssetSources,
    attachment: profileChangeRequestIllustrationAttachment,
  },
  requestApproved: {
    sources: resolveLeaveRecordedAssetSources,
    attachment: leaveRecordedIllustrationAttachment,
  },
  requestRejected: {
    sources: resolveLeaveRejectedAssetSources,
    attachment: leaveRejectedIllustrationAttachment,
  },
  attendanceNotice: {
    sources: resolveLeaveRequestSubmittedAssetSources,
    attachment: leaveRequestSubmittedIllustrationAttachment,
  },
};

export type MailAttachment = {
  filename: string;
  content: Buffer;
  contentType: string;
  cid?: string;
  contentDisposition?: "inline" | "attachment";
};

export const mailAttachmentsFor = (name: MailName, useHostedImages = false): MailAttachment[] => {
  if (useHostedImages) return [];
  if (isCardTemplate(name)) return [CARD_ART[name].attachment];
  if (name === "announcement") return [announcementIllustrationAttachment];
  if (name === "leaveRecorded" || name === "compOffApproved" || name === "serviceRequestApproved") {
    return [leaveRecordedIllustrationAttachment];
  }
  if (
    name === "leaveRejected" ||
    name === "leaveWithdrawn" ||
    name === "compOffRejected" ||
    name === "serviceRequestRejected"
  ) {
    return [leaveRejectedIllustrationAttachment];
  }
  if (name === "policyAcknowledgement") {
    return [policyAcknowledgementIllustrationAttachment, announcementIllustrationAttachment];
  }
  if (name === "loginOtp") {
    return [signInCodeIllustrationAttachment];
  }
  if (name === "leaveSubmitted" || name === "compOffSubmitted") {
    return [leaveRequestSubmittedIllustrationAttachment];
  }
  if (name === "profileChangeRequest") {
    return [profileChangeRequestIllustrationAttachment];
  }
  if (name === "serviceRequestSubmitted" || name === "serviceRequestWithdrawn") {
    return [serviceRequestSubmittedIllustrationAttachment];
  }
  return [];
};

export const deliverMail = async (
  mailer: Mailer,
  message: { to: string; subject: string; html: string },
  attachments: MailAttachment[] = [],
  options: { includeBrandMark?: boolean } = {},
) => {
  if (needsPasswordAgain(mailer.config)) {
    throw new Error(SMTP_PASSWORD_AGAIN_MESSAGE);
  }
  const includeBrandMark = options.includeBrandMark ?? true;
  await mailer.transporter.sendMail({
    from: `"${mailer.config.fromName}" <${mailer.config.fromEmail}>`,
    ...message,
    attachments: [...(includeBrandMark ? brandAttachments : []), ...attachments],
  });
};

export const sendMail = async (
  to: string,
  name: MailName,
  vars: Record<string, string>,
  options: { organizationId?: string | null; attachments?: MailAttachment[] } = {},
) => {
  const mailer = await getMailer();
  if (!mailer) {
    console.warn(`[mail] skipped ${name} to ${to}: SMTP is not configured`);
    return { sent: false };
  }

  const brand = await resolveMailBrand(options.organizationId);
  const rendered = renderMail(name, vars, brand);
  await deliverMail(
    mailer,
    { to, subject: rendered.subject, html: rendered.html },
    [
      ...(brand.logo ? [brand.logo] : []),
      ...mailAttachmentsFor(name, rendered.useHostedImages),
      ...(options.attachments ?? []),
    ],
    { includeBrandMark: !rendered.useHostedImages },
  );
  return { sent: true };
};

type SmtpSendConfig = {
  host: string;
  port: number;
  username: string;
  password: string;
  fromEmail: string;
  fromName: string;
};

export const sendSmtpTestMail = async (
  to: string,
  override?: Partial<SmtpSendConfig>,
): Promise<{ sent: true }> => {
  const stored = await getSmtpConfig();
  if (!stored && !override?.host) {
    throw new Error("SMTP is not configured. Save mail settings first.");
  }

  const config: SmtpSendConfig = {
    host: override?.host?.trim() || stored!.host,
    port: override?.port ?? stored!.port,
    username: override?.username?.trim() || stored!.username,
    password: override?.password || stored!.password,
    fromEmail: override?.fromEmail?.trim() || stored!.fromEmail,
    fromName: override?.fromName?.trim() || stored!.fromName,
  };

  if (config.username && !config.password) {
    throw new Error("SMTP password is required to send a test email.");
  }

  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth:
      config.username && config.password
        ? { user: config.username, pass: config.password }
        : undefined,
  });

  const template = renderMail(
    "smtpTest",
    { fromEmail: config.fromEmail },
    await resolveMailBrand(),
  );
  await transporter.sendMail({
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to,
    subject: template.subject,
    html: template.html,
    attachments: brandAttachments,
  });

  return { sent: true };
};
