type MailVars = Record<string, string>;

const wrap = (title: string, body: string) => `<!doctype html>
<html>
  <body style="margin:0;background:#0f172a;font-family:Segoe UI,system-ui,sans-serif;color:#e2e8f0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0f172a;padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#1e293b;border-radius:16px;padding:32px;text-align:left;">
            <tr>
              <td>
                <p style="margin:0 0 8px;color:#38bdf8;font-size:12px;letter-spacing:0.16em;text-transform:uppercase;">MittArv HRMS</p>
                <h1 style="margin:0 0 16px;font-size:24px;color:#f8fafc;">${title}</h1>
                ${body}
                <p style="margin:28px 0 0;color:#64748b;font-size:12px;">Open-source HR for teams that want to own their data.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

const button = (href: string, label: string) =>
  `<p style="margin:24px 0 0;"><a href="${href}" style="display:inline-block;background:#0ea5e9;color:#0f172a;text-decoration:none;font-weight:600;padding:12px 18px;border-radius:8px;">${label}</a></p>`;

export const mailTemplates = {
  superadminWelcome: (vars: MailVars) => ({
    subject: "Your MittArv HRMS superadmin is ready",
    html: wrap(
      `Welcome, ${vars.firstName}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Setup is complete. You can create organizations and invite their admins from the platform console.</p>${button(vars.appUrl, "Open HRMS")}`,
    ),
  }),
  smtpTest: (vars: MailVars) => ({
    subject: "MittArv HRMS mail test",
    html: wrap(
      "Mail is working",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">SMTP is configured for <strong style="color:#f8fafc;">${vars.fromEmail}</strong>. Invites and onboarding mail will use this inbox.</p>`,
    ),
  }),
  adminInvite: (vars: MailVars) => ({
    subject: `You are invited to administer ${vars.orgName} [${vars.inviteCode}]`,
    html: wrap(
      `Join ${vars.orgName}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">${vars.inviterName} invited you as an organization admin on MittArv HRMS. Choose your password and brand colors to finish setup.</p>${button(vars.inviteUrl, "Accept invite")}<p style="margin:16px 0 0;color:#94a3b8;font-size:13px;">Invite code: ${vars.inviteCode}. This link expires in 7 days; use the newest email if you receive another invite.</p>`,
    ),
  }),
  employeeInvite: (vars: MailVars) => ({
    subject: `Join ${vars.orgName} on MittArv HRMS [${vars.inviteCode}]`,
    html: wrap(
      `You're on the team`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">${vars.inviterName} added you to <strong style="color:#f8fafc;">${vars.orgName}</strong>. Set your password to get started.</p>${button(vars.inviteUrl, "Complete signup")}<p style="margin:16px 0 0;color:#94a3b8;font-size:13px;">Invite code: ${vars.inviteCode}. Use the newest email if you receive another invite.</p>`,
    ),
  }),
  adminWelcome: (vars: MailVars) => ({
    subject: `Welcome to ${vars.orgName}`,
    html: wrap(
      `Hi ${vars.firstName}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Your admin account is live. You can now onboard employees and configure modules that are enabled for ${vars.orgName}.</p>${button(vars.appUrl, "Go to dashboard")}`,
    ),
  }),
  passwordReset: (vars: MailVars) => ({
    subject: "Reset your MittArv HRMS password",
    html: wrap(
      "Reset your password",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">We received a request to reset the password for <strong style="color:#f8fafc;">${vars.email}</strong>.</p><p style="margin:16px 0 0;line-height:1.6;color:#cbd5e1;">Use the secure link below to choose a new password. This link expires in ${vars.expiresIn} and can be used only once.</p>${button(vars.resetUrl, "Reset password")}<p style="margin:16px 0 0;color:#94a3b8;font-size:13px;">If you did not request this change, you can ignore this email.</p>`,
    ),
  }),
};
