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

export const mailTemplates = {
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
        `Use this code to sign in to ${ui.strong(vars.orgName)}. It expires in ${vars.expiresIn}.`,
      ) +
      ui.code(vars.code) +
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
