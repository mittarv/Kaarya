import { KAARYA_MARK_CID } from "./kaarya-mark.js";
import type { MailBrand } from "./mail-brand.js";

type MailVars = Record<string, string>;

type MailContent = { subject: string; title: string; body: string };

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** Building blocks for template bodies. Values passed in must already be HTML-escaped. */
export const mailUi = ({ colors }: MailBrand) => ({
  p: (html: string) =>
    `<p style="margin:0 0 14px;font-family:${FONT};font-size:15px;line-height:24px;color:${colors.body};">${html}</p>`,
  strong: (html: string) => `<strong style="color:${colors.ink};font-weight:600;">${html}</strong>`,
  note: (html: string) =>
    `<p style="margin:20px 0 0;font-family:${FONT};font-size:13px;line-height:20px;color:${colors.muted};">${html}</p>`,
  button: (href: string, label: string) =>
    `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:24px auto 4px;"><tr><td bgcolor="${colors.primary}" style="border-radius:10px;background:${colors.primary};"><a href="${href}" target="_blank" style="display:inline-block;padding:13px 24px;font-family:${FONT};font-size:15px;font-weight:600;line-height:20px;color:${colors.onPrimary};text-decoration:none;border-radius:10px;">${label}</a></td></tr></table>`,
  code: (value: string) =>
    `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 18px;"><tr><td bgcolor="${colors.tint}" style="background:${colors.tint};border:1px solid ${colors.line};border-radius:12px;padding:14px 22px;font-family:'SFMono-Regular',Menlo,Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:${colors.ink};">${value}</td></tr></table>`,
});

type MailUi = ReturnType<typeof mailUi>;

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("") || "K";

/** `brandName` and `brandLogo` must already be HTML-escaped. */
export const mailLayout = (
  brand: MailBrand,
  brandName: string,
  brandLogo: string | null,
  content: Pick<MailContent, "title" | "body">,
) => {
  const { colors } = brand;
  const mark = brandLogo
    ? `<img src="${brandLogo}" alt="${brandName}" height="40" style="display:block;height:40px;width:auto;max-width:160px;border:0;border-radius:8px;" />`
    : `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="40" height="40" align="center" valign="middle" bgcolor="${colors.primary}" style="width:40px;height:40px;border-radius:10px;background:${colors.primary};font-family:${FONT};font-size:15px;font-weight:700;color:${colors.onPrimary};">${initials(brandName)}</td></tr></table>`;

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${content.title}</title>
  </head>
  <body style="margin:0;padding:0;background:${colors.page};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${content.title}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${colors.page}" style="background:${colors.page};">
      <tr>
        <td align="center" style="padding:36px 16px 40px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
            <tr>
              <td style="padding:0 4px 20px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td valign="middle" style="padding-right:12px;">${mark}</td>
                    <td valign="middle" style="font-family:${FONT};font-size:17px;font-weight:600;line-height:24px;color:${colors.ink};">${brandName}</td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${colors.line};border-radius:16px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td height="5" bgcolor="${colors.primary}" style="height:5px;background:${colors.primary};border-radius:16px 16px 0 0;font-size:0;line-height:0;">&nbsp;</td>
                  </tr>
                  <tr>
                    <td style="padding:30px 32px 30px;">
                      <h1 style="margin:0 0 16px;font-family:${FONT};font-size:22px;font-weight:700;line-height:30px;color:${colors.ink};">${content.title}</h1>
                      ${content.body}
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:22px 16px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${colors.muted};">
                This email was sent by ${brandName}.
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:18px 0 0;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td valign="middle" style="padding-right:8px;font-family:${FONT};font-size:12px;line-height:20px;color:${colors.muted};">Powered by</td>
                    <td valign="middle"><img src="cid:${KAARYA_MARK_CID}" alt="Kaarya" width="80" height="20" style="display:block;width:80px;height:20px;border:0;" /></td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

/** Responsive standalone layout for the Announcement Email design (desktop + mobile). */
export const announcementMailLayout = (
  _brand: MailBrand,
  brandName: string,
  content: {
    subject: string;
    badge: string;
    mobileBadge?: string;
    heading: string;
    mobileHeading?: string;
    compactMobileHero?: boolean;
    greeting: string;
    description: string;
    mobileDescription?: string;
    detailsRows: string;
    customBodyHtml?: string;
    ctaUrl: string;
    ctaLabel: string;
    mobileCtaLabel?: string;
    footnote: string;
    mobileFootnote?: string;
    illustrationSrc: string;
    mobileIllustrationSrc?: string;
    kaaryaLogoSrc: string;
  },
) => {
  const pageBg = "#f1f2f6";
  const heroBg = "#eceeff";
  const panelBg = "#eceeff";
  const primary = "#3b4cd9";
  const ink = "#1c2448";
  const body = "#4b5563";
  const muted = "#6b7280";
  const line = "#e5e7eb";
  const hasMobileArt = Boolean(
    content.mobileIllustrationSrc && content.mobileIllustrationSrc !== content.illustrationSrc,
  );

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>${content.heading}</title>
    <style>
      @media only screen and (max-width: 600px) {
        .email-outer { padding: 20px 12px 28px !important; }
        .email-hero-pad { padding: 24px 20px 16px !important; }
        .email-hero-col { display: block !important; width: 100% !important; text-align: center !important; padding-right: 0 !important; }
        .email-badge-wrap { margin: 0 auto 14px !important; }
        .email-heading { font-size: 28px !important; line-height: 34px !important; text-align: center !important; }
        .email-art-col { display: block !important; width: 100% !important; text-align: center !important; padding-top: 12px !important; }
        .email-art-bg { margin: 0 auto !important; width: 168px !important; height: 140px !important; background-size: 168px 140px !important; }
        .email-desktop-only { display: none !important; max-height: 0 !important; overflow: hidden !important; }
        .email-mobile-only { display: block !important; max-height: none !important; overflow: visible !important; font-size: inherit !important; line-height: inherit !important; }
        .email-mobile-only-inline { display: inline !important; font-size: inherit !important; line-height: inherit !important; }
        .email-art-mobile { display: table !important; margin: 0 auto !important; width: 168px !important; height: 140px !important; background-size: 168px 140px !important; }
        .email-body-pad { padding: 24px 20px 24px !important; }
        .email-cta-table { width: 100% !important; }
        .email-cta-link { display: block !important; text-align: center !important; }
        .email-otp-wrap { width: 100% !important; }
        .email-otp-wrap-pad { padding: 12px 10px !important; }
        .email-otp-table { width: 100% !important; table-layout: fixed !important; }
        .email-otp-cell { padding: 0 3px !important; width: 16.66% !important; }
        .email-otp-box { width: 100% !important; height: 42px !important; font-size: 20px !important; line-height: 42px !important; }
        .email-hero-compact .email-hero-col { display: table-cell !important; width: auto !important; text-align: left !important; padding-right: 10px !important; }
        .email-hero-compact .email-badge-wrap { margin: 0 0 10px !important; }
        .email-hero-compact .email-heading { font-size: 22px !important; line-height: 28px !important; text-align: left !important; }
        .email-hero-compact .email-art-col { display: table-cell !important; width: 112px !important; text-align: right !important; padding-top: 0 !important; }
        .email-hero-compact .email-art-bg { margin: 0 0 0 auto !important; width: 112px !important; height: 93px !important; background-size: 112px 93px !important; }
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background:${pageBg};">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${content.heading}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${pageBg}" style="background:${pageBg};">
      <tr>
        <td align="center" class="email-outer" style="padding:32px 16px 36px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;">
            <tr>
              <td style="padding:0 4px 16px;font-family:${FONT};font-size:15px;font-weight:700;letter-spacing:0.4px;line-height:22px;color:${ink};word-break:break-word;">
                ${brandName}
              </td>
            </tr>
            <tr>
              <td bgcolor="#f7f7fb" style="background:#f7f7fb;border:1px solid ${line};border-radius:16px;overflow:hidden;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td bgcolor="${heroBg}" class="email-hero-pad" style="background:${heroBg};border-radius:16px 16px 0 0;padding:28px 32px 24px;">
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"${content.compactMobileHero ? ' class="email-hero-compact"' : ""}>
                        <tr>
                          <td class="email-hero-col" valign="middle" style="padding-right:16px;">
                            <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="email-badge-wrap" style="margin:0 0 14px;">
                              <tr>
                                <td bgcolor="#ffffff" style="background:#ffffff;border-radius:999px;padding:5px 12px;font-family:${FONT};font-size:11px;font-weight:600;letter-spacing:0.6px;line-height:14px;color:${primary};text-transform:uppercase;">
                                  ${
                                    content.mobileBadge && content.mobileBadge !== content.badge
                                      ? `<span class="email-desktop-only">${content.badge}</span><!--[if !mso]><!--><span class="email-mobile-only-inline" style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:0;line-height:0;">${content.mobileBadge}</span><!--<![endif]-->`
                                      : content.badge
                                  }
                                </td>
                              </tr>
                            </table>
                            <h1 class="email-heading" style="margin:0;font-family:${FONT};font-size:32px;font-weight:800;line-height:38px;color:${ink};word-break:break-word;">${
                              content.mobileHeading && content.mobileHeading !== content.heading
                                ? `<span class="email-desktop-only">${content.heading}</span><!--[if !mso]><!--><span class="email-mobile-only-inline" style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:0;line-height:0;">${content.mobileHeading}</span><!--<![endif]-->`
                                : content.heading
                            }</h1>
                          </td>
                          <td class="email-art-col" width="190" align="right" valign="middle" style="width:190px;">
                            <!--[if gte mso 9]>
                            <v:rect xmlns:v="urn:schemas-microsoft-com:vml" fill="true" stroke="false" style="width:184px;height:153px;">
                              <v:fill type="frame" src="${content.illustrationSrc}" color="${heroBg}" />
                              <v:textbox inset="0,0,0,0">
                            <![endif]-->
                            <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="${hasMobileArt ? "email-art-bg email-desktop-only" : "email-art-bg"}" width="184" height="153" style="width:184px;height:153px;margin-left:auto;">
                              <tr>
                                <td class="email-art-bg" width="184" height="153" background="${content.illustrationSrc}" role="img" aria-label="Email hero illustration" style="width:184px;height:153px;background-image:url('${content.illustrationSrc}');background-size:184px 153px;background-repeat:no-repeat;background-position:center;font-size:0;line-height:0;">&nbsp;</td>
                              </tr>
                            </table>
                            <!--[if gte mso 9]>
                              </v:textbox>
                            </v:rect>
                            <![endif]-->
                            ${
                              hasMobileArt
                                ? `<!--[if !mso]><!--><table role="presentation" cellpadding="0" cellspacing="0" border="0" class="email-art-bg email-art-mobile" width="168" height="140" style="display:none;mso-hide:all;width:168px;height:140px;margin:0 auto;">
                              <tr>
                                <td class="email-art-bg" width="168" height="140" background="${content.mobileIllustrationSrc}" role="img" aria-label="Mobile announcement illustration" style="width:168px;height:140px;background-image:url('${content.mobileIllustrationSrc}');background-size:168px 140px;background-repeat:no-repeat;background-position:center;font-size:0;line-height:0;">&nbsp;</td>
                              </tr>
                            </table><!--<![endif]-->`
                                : ""
                            }
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td class="email-body-pad" style="padding:26px 32px 28px;">
                      ${
                        content.greeting
                          ? `<p style="margin:0 0 10px;font-family:${FONT};font-size:16px;font-weight:700;line-height:24px;color:${ink};">${content.greeting}</p>`
                          : ""
                      }
                      ${
                        content.mobileDescription &&
                        content.mobileDescription !== content.description
                          ? `<p class="email-desktop-only" style="margin:0 0 20px;font-family:${FONT};font-size:15px;line-height:23px;color:${body};word-break:break-word;">${content.description}</p><!--[if !mso]><!--><p class="email-mobile-only" style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:0;line-height:0;margin:0 0 20px;font-family:${FONT};color:${body};word-break:break-word;">${content.mobileDescription}</p><!--<![endif]-->`
                          : `<p style="margin:0 0 20px;font-family:${FONT};font-size:15px;line-height:23px;color:${body};word-break:break-word;">${content.description}</p>`
                      }
                      ${content.customBodyHtml ?? ""}
                      ${
                        content.detailsRows
                          ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${panelBg}" style="background:${panelBg};border-radius:12px;margin:0 0 24px;">
                        <tr>
                          <td style="padding:14px 20px;">
                            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                              ${content.detailsRows}
                            </table>
                          </td>
                        </tr>
                      </table>`
                          : ""
                      }
                      ${
                        content.ctaUrl
                          ? `<table role="presentation" align="center" cellpadding="0" cellspacing="0" border="0" class="email-cta-table" style="margin:4px auto 22px;">
                        <tr>
                          <td bgcolor="${primary}" align="center" style="border-radius:8px;background:${primary};">
                            <a class="email-cta-link" href="${content.ctaUrl}" target="_blank" style="display:inline-block;padding:12px 28px;font-family:${FONT};font-size:14px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:8px;">${
                              content.mobileCtaLabel && content.mobileCtaLabel !== content.ctaLabel
                                ? `<span class="email-desktop-only">${content.ctaLabel}</span><!--[if !mso]><!--><span class="email-mobile-only-inline" style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:0;line-height:0;">${content.mobileCtaLabel}</span><!--<![endif]-->`
                                : content.ctaLabel
                            }</a>
                          </td>
                        </tr>
                      </table>`
                          : ""
                      }
                      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td style="border-top:1px solid ${line};padding-top:16px;font-family:${FONT};font-size:13px;line-height:20px;color:${muted};">
                            ${
                              content.mobileFootnote && content.mobileFootnote !== content.footnote
                                ? `<span class="email-desktop-only">${content.footnote}</span><!--[if !mso]><!--><span class="email-mobile-only-inline" style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:0;line-height:0;">${content.mobileFootnote}</span><!--<![endif]-->`
                                : content.footnote
                            }
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:20px 16px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${muted};">
                Sent by ${brandName}
              </td>
            </tr>
            <tr>
              <td align="center" style="padding:6px 0 0;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td valign="middle" style="padding-right:6px;font-family:${FONT};font-size:12px;line-height:20px;color:${muted};">Powered by</td>
                    <td valign="middle"><img src="${content.kaaryaLogoSrc}" alt="Kaarya" width="70" height="20" style="display:block;width:70px;height:20px;border:0;" /></td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
};

const announcementDetailRow = (label: string, value: string) =>
  `<tr>
    <td valign="top" width="90" style="width:90px;padding:6px 8px 6px 0;font-family:${FONT};font-size:14px;line-height:20px;color:#4b5563;">${label}</td>
    <td valign="top" width="16" style="width:16px;padding:6px 8px 6px 0;font-family:${FONT};font-size:14px;line-height:20px;color:#1c2448;">-</td>
    <td valign="top" style="padding:6px 0;font-family:${FONT};font-size:14px;font-weight:700;line-height:20px;color:#1c2448;word-break:break-word;">${value}</td>
  </tr>`;

export const announcementMailContent = (vars: MailVars) => {
  const hasHoliday = Boolean(vars.holidayName || vars.holidayDate);
  const detailsRows = [
    vars.employeeName ? announcementDetailRow("Employee", vars.employeeName) : "",
    vars.workedOn ? announcementDetailRow("Worked On", vars.workedOn) : "",
    vars.requestedCompOffDate
      ? announcementDetailRow("Requested comp-off date", vars.requestedCompOffDate)
      : "",
    vars.approvedCompOff ? announcementDetailRow("Approved Comp-Off", vars.approvedCompOff) : "",
    vars.requestedCompOff
      ? announcementDetailRow("Requested Comp-Off", vars.requestedCompOff)
      : "",
    vars.approvedBy ? announcementDetailRow("Approved By", vars.approvedBy) : "",
    vars.rejectedBy ? announcementDetailRow("Rejected By", vars.rejectedBy) : "",
    vars.validUntil ? announcementDetailRow("Valid Until", vars.validUntil) : "",
    vars.requestType ? announcementDetailRow("Request Type", vars.requestType) : "",
    vars.requestNumber ? announcementDetailRow("Request Number", vars.requestNumber) : "",
    vars.requestSubject ? announcementDetailRow("Subject", vars.requestSubject) : "",
    vars.requestedOn ? announcementDetailRow("Requested On", vars.requestedOn) : "",
    vars.requestDescription ? announcementDetailRow("Description", vars.requestDescription) : "",
    vars.requestStatus ? announcementDetailRow("Status", vars.requestStatus) : "",
    vars.leaveType ? announcementDetailRow("Leave Type", vars.leaveType) : "",
    vars.requestDate ? announcementDetailRow("Request date", vars.requestDate) : "",
    vars.leaveDate ? announcementDetailRow("Leave date", vars.leaveDate) : "",
    vars.reasonForRejection
      ? announcementDetailRow("Reason for rejection", vars.reasonForRejection)
      : "",
    vars.withdrawalReason ? announcementDetailRow("Reason", vars.withdrawalReason) : "",
    vars.reason ? announcementDetailRow("Reason", vars.reason) : "",
    vars.holidayName ? announcementDetailRow("Holiday", vars.holidayName) : "",
    vars.holidayDate ? announcementDetailRow("Date", vars.holidayDate) : "",
    vars.policyName ? announcementDetailRow("Policy Name", vars.policyName) : "",
    vars.policyVersion ? announcementDetailRow("Policy Version", vars.policyVersion) : "",
    vars.actionRequired ? announcementDetailRow("Action Required", vars.actionRequired) : "",
  ]
    .filter(Boolean)
    .join("");
  const heading = vars.heading || (hasHoliday ? "Holiday announcement" : "Team announcement");
  const description =
    vars.description ||
    (hasHoliday
      ? "We&rsquo;re sharing a holiday update with the team. Open the announcement for the full details."
      : vars.body || "We&rsquo;re sharing an update with the team. Open the announcement for the full details.");

  return {
    subject: vars.subject || heading,
    badge: vars.badge || "TEAM UPDATE",
    mobileBadge: vars.mobileBadge || "",
    heading,
    mobileHeading: vars.mobileHeading || "",
    greeting: `Hi ${vars.firstName || "there"},`,
    description,
    mobileDescription: vars.mobileDescription || "",
    detailsRows,
    ctaUrl: vars.ctaUrl || "",
    ctaLabel: vars.ctaLabel || "View More Details",
    mobileCtaLabel: vars.mobileCtaLabel || "",
    footnote:
      vars.footnote ||
      "You&rsquo;re receiving this email because you&rsquo;re part of the announcement audience.",
    mobileFootnote: vars.mobileFootnote || "",
  };
};

export const renderOtpCodeBoxes = (escapedCode: string) => {
  const digits = [...escapedCode.trim()];
  if (!digits.length) return "";
  const cells = digits
    .map(
      (digit) =>
        `<td class="email-otp-cell" align="center" valign="middle" style="padding:0 4px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr>
              <td class="email-otp-box" width="40" height="44" align="center" valign="middle" bgcolor="#ffffff" style="width:40px;height:44px;background:#ffffff;border-radius:8px;font-family:${FONT};font-size:22px;font-weight:700;line-height:44px;color:#1c2448;text-align:center;">${digit}</td>
            </tr>
          </table>
        </td>`,
    )
    .join("");
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="email-otp-wrap" bgcolor="#eceeff" style="background:#eceeff;border-radius:12px;margin:0 0 24px;">
    <tr>
      <td class="email-otp-wrap-pad" style="padding:14px 16px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="email-otp-table">
          <tr>${cells}</tr>
        </table>
      </td>
    </tr>
  </table>`;
};

export const mailTemplates = {
  compOffApproved: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "LEAVE UPDATE",
      heading: vars.heading || "Comp-Off Request Approved",
      description:
        vars.description ||
        "Your Comp-Off request has been approved. View the details below.",
      ctaLabel: vars.ctaLabel || "View comp off",
      footnote:
        vars.footnote ||
        "This is an automated notification regarding your Comp-Off request.",
    });
    return { subject: content.subject, title: content.heading, body: content.description };
  },
  compOffRejected: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "LEAVE UPDATE",
      heading: vars.heading || "Comp-Off Request Rejected",
      description:
        vars.description ||
        "Your Comp-Off request has been reviewed and rejected. Please check the details below.",
      ctaLabel: vars.ctaLabel || "View comp off",
      footnote:
        vars.footnote ||
        "This is an automated notification regarding your Comp-Off request.",
    });
    return { subject: content.subject, title: content.heading, body: content.description };
  },
  serviceRequestApproved: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "SERVICE REQUEST",
      heading: vars.heading || "Service Request Approved",
      description:
        vars.description ||
        (vars.requestType
          ? `Your service request for ${vars.requestType} has been approved.`
          : "Your service request has been approved."),
      ctaLabel: vars.ctaLabel || "View request",
      footnote:
        vars.footnote ||
        "This is an automated notification regarding your service request.",
    });
    return { subject: content.subject, title: content.heading, body: content.description };
  },
  serviceRequestRejected: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "SERVICE REQUEST",
      heading: vars.heading || "Service Request Rejected",
      description:
        vars.description ||
        (vars.requestType
          ? `Your service request for ${vars.requestType} has been reviewed and rejected. Please check the details below.`
          : "Your service request has been reviewed and rejected. Please check the details below."),
      ctaLabel: vars.ctaLabel || "View request",
      footnote:
        vars.footnote ||
        "This is an automated notification regarding your service request.",
    });
    return { subject: content.subject, title: content.heading, body: content.description };
  },
  serviceRequestWithdrawn: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "SERVICE REQUEST",
      heading: vars.heading || "Service Request Withdrawn",
      description:
        vars.description ||
        (vars.employeeName && vars.requestType
          ? `${vars.employeeName} has withdrawn their service request for ${vars.requestType}. No further action is required.`
          : "A service request has been withdrawn. No further action is required."),
      ctaLabel: vars.ctaLabel || "View request",
      footnote:
        vars.footnote ||
        "This is an automated notification regarding a withdrawn service request.",
    });
    return { subject: content.subject, title: content.heading, body: content.description };
  },
  compOffSubmitted: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "LEAVE UPDATE",
      heading: vars.heading || "New Comp-Off Request Submitted",
      description:
        vars.description ||
        (vars.employeeName
          ? `${vars.employeeName} has submitted a Compensatory off request for your approval.`
          : "An employee has submitted a Compensatory off request for your approval."),
      ctaLabel: vars.ctaLabel || "Review request",
      footnote:
        vars.footnote ||
        "This notification has been sent to you for review and necessary action.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  serviceRequestSubmitted: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "SERVICE REQUEST",
      heading: vars.heading || "New service request submitted",
      description:
        vars.description ||
        (vars.employeeName
          ? `${vars.employeeName} has submitted a service request for your approval.`
          : "An employee has submitted a service request for your approval."),
      ctaLabel: vars.ctaLabel || "Review request",
      footnote:
        vars.footnote ||
        "This notification has been sent to you for review and necessary action.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  leaveSubmitted: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "LEAVE UPDATE",
      heading: vars.heading || "New Leave Request Submitted",
      description:
        vars.description ||
        (vars.employeeName
          ? `${vars.employeeName} has submitted a leave request for your approval.`
          : "An employee has submitted a leave request for your approval."),
      ctaLabel: vars.ctaLabel || "Review request",
      footnote:
        vars.footnote ||
        "This is an automated notification to inform you of a pending employee leave request.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  profileChangeRequest: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "PROFILE UPDATE",
      heading: vars.heading || "Profile Change Request",
      description:
        vars.description ||
        (vars.employeeName
          ? `${vars.employeeName} has requested an update to their profile details. Please review and approve the changes.`
          : "An employee has requested an update to their profile details. Please review and approve the changes."),
      ctaLabel: vars.ctaLabel || "Review request",
      footnote:
        vars.footnote ||
        "This notification has been sent to you for review and necessary action.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  policyAcknowledgement: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "POLICY UPDATE",
      heading: vars.heading || "Acknowledge New Policy",
      description:
        vars.description ||
        (vars.policyName
          ? `${vars.policyName} is waiting for your acknowledgement.`
          : "A policy is waiting for your acknowledgement."),
      ctaLabel: vars.ctaLabel || "Review Policy",
      footnote:
        vars.footnote ||
        "This notification is a reminder to review and acknowledge the assigned policies.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  leaveRejected: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "LEAVE UPDATE",
      heading: vars.heading || "Leave request rejected",
      description:
        vars.description ||
        "Your leave request has been reviewed and rejected. Please check the details below.",
      ctaLabel: vars.ctaLabel || "View leave",
      footnote:
        vars.footnote || "This is an automated notification regarding your leave request.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  leaveWithdrawn: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "LEAVE UPDATE",
      heading: vars.heading || "Leave request withdrawn",
      description:
        vars.description || "A leave request has been withdrawn. View the details below.",
      ctaLabel: vars.ctaLabel || "View leave",
      footnote:
        vars.footnote || "This is an automated notification regarding your leave request.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  leaveRecorded: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent({
      ...vars,
      badge: vars.badge || "LEAVE UPDATE",
      heading: vars.heading || "Leave recorded successfully",
      description:
        vars.description ||
        "Your leave request has been successfully recorded. View the details below.",
      ctaLabel: vars.ctaLabel || "View leave",
      footnote:
        vars.footnote || "This is an automated notification regarding your leave request.",
    });
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  announcement: (vars: MailVars, _ui: MailUi): MailContent => {
    const content = announcementMailContent(vars);
    return {
      subject: content.subject,
      title: content.heading,
      body: content.description,
    };
  },
  superadminWelcome: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: "Your Kaarya superadmin is ready",
    title: `Welcome, ${vars.firstName}`,
    body:
      ui.p(
        "Setup is complete. You can create entities and invite their admins from the platform console.",
      ) + ui.button(vars.appUrl, "Open Kaarya"),
  }),
  smtpTest: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: "Kaarya mail test",
    title: "Mail is working",
    body: ui.p(
      `SMTP is configured for ${ui.strong(vars.fromEmail)}. Invites and onboarding mail will use this inbox.`,
    ),
  }),
  adminInvite: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `You are invited to administer ${vars.orgName}`,
    title: `Join ${vars.orgName}`,
    body:
      ui.p(
        `${vars.inviterName} invited you as an entity administrator on Kaarya. Accept the invitation to finish setup.`,
      ) +
      ui.button(vars.inviteUrl, "Accept invitation") +
      ui.note("This link expires in 7 days."),
  }),
  adminAssigned: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `You have been added as an administrator of ${vars.orgName}`,
    title: `Hi ${vars.firstName}`,
    body:
      ui.p(
        `${vars.inviterName} added you as an entity administrator for ${ui.strong(vars.orgName)} on Kaarya. You can now access and manage this entity using your Kaarya account.`,
      ) + ui.button(vars.appUrl, "Open Kaarya"),
  }),
  profileChangePending: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `Profile change waiting for approval · ${vars.orgName}`,
    title: "Profile change to review",
    body: ui.p(
      `${vars.employeeName} submitted a ${vars.section} update. It stays pending until an administrator approves it.`,
    ),
  }),
  profileChangeDecision: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `Profile change ${vars.status} · ${vars.orgName}`,
    title: `Profile change ${vars.status}`,
    body: ui.p(`Hi ${vars.firstName}, your ${vars.section} update was ${ui.strong(vars.status)}.`),
  }),
  policyPublished: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `${vars.policyTitle} published · ${vars.orgName}`,
    title: "A policy was published",
    body:
      ui.p(
        `Hi ${vars.firstName}, ${ui.strong(vars.policyTitle)} is now published for ${vars.orgName}.`,
      ) + ui.button(vars.appUrl, "Open Kaarya"),
  }),
  employeeAdded: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `You have been added to ${vars.orgName}`,
    title: `Hi ${vars.firstName}`,
    body:
      ui.p(
        `You are now an employee of ${ui.strong(vars.orgName)}. Sign in with this email address using Google or a one-time code, then complete your profile.`,
      ) + ui.button(vars.appUrl, "Open Kaarya"),
  }),
  employeeInvite: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `Join ${vars.orgName} on Kaarya`,
    title: "You're on the team",
    body:
      ui.p(
        `${vars.inviterName} added you to ${ui.strong(vars.orgName)}. Accept the invitation to get started.`,
      ) + ui.button(vars.inviteUrl, "Complete signup"),
  }),
  adminWelcome: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `Welcome to ${vars.orgName}`,
    title: `Hi ${vars.firstName}`,
    body:
      ui.p(
        `Your admin account is live. You can now onboard employees and configure modules that are enabled for ${vars.orgName}.`,
      ) + ui.button(vars.appUrl, "Go to dashboard"),
  }),
  loginOtp: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `Your ${vars.orgName} sign-in code`,
    title: "Your sign-in code",
    body:
      ui.p(
        `Use this code to sign in to ${vars.orgName}. It expires in ${vars.expiresIn}.`,
      ) +
      renderOtpCodeBoxes(vars.code || "") +
      ui.note("If you did not request this code, you can ignore this email."),
  }),
  finalPayslip: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: `Your final payslip for ${vars.periodLabel} · ${vars.orgName}`,
    title: "Your final payslip",
    body:
      ui.p(`Hi ${vars.firstName},`) +
      ui.p(
        `Your payslip for ${ui.strong(vars.periodLabel)} from ${vars.orgName} is attached as a PDF. Keep it for your records, since you may no longer be able to sign in to download it.`,
      ) +
      ui.note("Reply to your HR team if anything on it looks wrong."),
  }),
  notification: (vars: MailVars, ui: MailUi): MailContent => ({
    subject: vars.subject,
    title: vars.heading,
    body:
      ui.p(`Hi ${vars.firstName},`) +
      ui.p(vars.body) +
      (vars.ctaUrl ? ui.button(vars.ctaUrl, vars.ctaLabel || "Open Kaarya") : "") +
      (vars.footnote ? ui.note(vars.footnote) : ""),
  }),
};
