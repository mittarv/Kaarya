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
                <p style="margin:0 0 8px;color:#38bdf8;font-size:12px;letter-spacing:0.16em;text-transform:uppercase;">Karya</p>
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
    subject: "Your Karya superadmin is ready",
    html: wrap(
      `Welcome, ${vars.firstName}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Setup is complete. You can create entities and invite their admins from the platform console.</p>${button(vars.appUrl, "Open Karya")}`,
    ),
  }),
  smtpTest: (vars: MailVars) => ({
    subject: "Karya mail test",
    html: wrap(
      "Mail is working",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">SMTP is configured for <strong style="color:#f8fafc;">${vars.fromEmail}</strong>. Invites and onboarding mail will use this inbox.</p>`,
    ),
  }),
  adminInvite: (vars: MailVars) => ({
    subject: `You are invited to administer ${vars.orgName} [${vars.inviteCode}]`,
    html: wrap(
      `Join ${vars.orgName}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">${vars.inviterName} invited you as an entity administrator on Karya. Accept the invitation to finish setup. Later sign-ins use a one-time code sent to this email.</p>${button(vars.inviteUrl, "Accept invitation")}<p style="margin:16px 0 0;color:#94a3b8;font-size:13px;">Invitation code: ${vars.inviteCode}. This link expires in 7 days; use the newest email if you receive another invitation.</p>`,
    ),
  }),
  profileChangePending: (vars: MailVars) => ({
    subject: `Profile change waiting for approval · ${vars.orgName}`,
    html: wrap(
      "Profile change to review",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">${vars.employeeName} submitted a ${vars.section} update. It stays pending until an administrator approves it.</p>`,
    ),
  }),
  profileChangeDecision: (vars: MailVars) => ({
    subject: `Profile change ${vars.status} · ${vars.orgName}`,
    html: wrap(
      `Profile change ${vars.status}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Hi ${vars.firstName}, your ${vars.section} update was <strong style="color:#f8fafc;">${vars.status}</strong>.</p>`,
    ),
  }),
  policyPublished: (vars: MailVars) => ({
    subject: `${vars.policyTitle} published · ${vars.orgName}`,
    html: wrap(
      "A policy was published",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Hi ${vars.firstName}, <strong style="color:#f8fafc;">${vars.policyTitle}</strong> is now published for ${vars.orgName}.</p>${button(vars.appUrl, "Open Karya")}`,
    ),
  }),
  employeeAdded: (vars: MailVars) => ({
    subject: `You have been added to ${vars.orgName}`,
    html: wrap(
      `Hi ${vars.firstName}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">You are now an employee of <strong style="color:#f8fafc;">${vars.orgName}</strong>. Sign in with this email address to open your workspace and complete your profile.</p>${button(vars.appUrl, "Open Karya")}`,
    ),
  }),
  employeeInvite: (vars: MailVars) => ({
    subject: `Join ${vars.orgName} on Karya [${vars.inviteCode}]`,
    html: wrap(
      `You're on the team`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">${vars.inviterName} added you to <strong style="color:#f8fafc;">${vars.orgName}</strong>. Accept the invitation to get started. Later sign-ins use a one-time code sent to this email.</p>${button(vars.inviteUrl, "Complete signup")}<p style="margin:16px 0 0;color:#94a3b8;font-size:13px;">Invite code: ${vars.inviteCode}. Use the newest email if you receive another invite.</p>`,
    ),
  }),
  adminWelcome: (vars: MailVars) => ({
    subject: `Welcome to ${vars.orgName}`,
    html: wrap(
      `Hi ${vars.firstName}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Your admin account is live. You can now onboard employees and configure modules that are enabled for ${vars.orgName}.</p>${button(vars.appUrl, "Go to dashboard")}`,
    ),
  }),
  loginOtp: (vars: MailVars) => ({
    subject: `Your ${vars.orgName} sign-in code`,
    html: wrap(
      "Your sign-in code",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Use this code to sign in to <strong style="color:#f8fafc;">${vars.orgName}</strong>. It expires in ${vars.expiresIn}.</p><p style="margin:24px 0;font-size:32px;letter-spacing:0.28em;font-weight:700;color:#f8fafc;">${vars.code}</p><p style="margin:0;color:#94a3b8;font-size:13px;">If you did not request this code, you can ignore this email.</p>`,
    ),
  }),
  leaveSubmitted: (vars: MailVars) => ({
    subject: `Leave request submitted · ${vars.orgName}`,
    html: wrap(
      "Leave request received",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Hi ${vars.firstName}, your <strong style="color:#f8fafc;">${vars.leaveType}</strong> request (${vars.startDate} → ${vars.endDate}, ${vars.dayCount} day(s)) was submitted and is pending approval.</p>`,
    ),
  }),
  leavePendingApproval: (vars: MailVars) => ({
    subject: `Leave to review · ${vars.orgName}`,
    html: wrap(
      "Leave pending your review",
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">${vars.employeeName} requested <strong style="color:#f8fafc;">${vars.leaveType}</strong> (${vars.startDate} → ${vars.endDate}, ${vars.dayCount} day(s)). Review it in Leave & Attendance → Approvals.</p>`,
    ),
  }),
  leaveDecision: (vars: MailVars) => ({
    subject: `Leave ${vars.status} · ${vars.orgName}`,
    html: wrap(
      `Leave ${vars.status}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Hi ${vars.firstName}, your <strong style="color:#f8fafc;">${vars.leaveType}</strong> request (${vars.startDate} → ${vars.endDate}, ${vars.dayCount} day(s)) was <strong style="color:#f8fafc;">${vars.status}</strong>${vars.decisionNote ? `. Note: ${vars.decisionNote}` : "."}</p>`,
    ),
  }),
  regularizationDecision: (vars: MailVars) => ({
    subject: `Attendance regularization ${vars.status} · ${vars.orgName}`,
    html: wrap(
      `Regularization ${vars.status}`,
      `<p style="margin:0;line-height:1.6;color:#cbd5e1;">Hi ${vars.firstName}, your regularization for <strong style="color:#f8fafc;">${vars.workDate}</strong> was <strong style="color:#f8fafc;">${vars.status}</strong>${vars.decisionNote ? `. Note: ${vars.decisionNote}` : "."}</p>`,
    ),
  }),
};
