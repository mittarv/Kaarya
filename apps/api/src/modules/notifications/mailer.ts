import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { smtpFromEnvironment } from "./smtp-from-env.js";
import { mailTemplates } from "./templates.js";

type MailName = keyof typeof mailTemplates;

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

export const missingSmtpMessage = async () => {
  const smtp = await getSmtpConfig();
  return smtp ? null : SMTP_REQUIRED_MESSAGE;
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
      password: stored.password,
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
export const renderMail = (name: MailName, vars: Record<string, string>) => {
  const escaped = Object.fromEntries(
    Object.entries(vars).map(([key, value]) => [key, escapeHtml(String(value ?? ""))]),
  );
  return { subject: mailTemplates[name](vars).subject, html: mailTemplates[name](escaped).html };
};

export const deliverMail = async (
  mailer: Mailer,
  message: { to: string; subject: string; html: string },
) => {
  await mailer.transporter.sendMail({
    from: `"${mailer.config.fromName}" <${mailer.config.fromEmail}>`,
    ...message,
  });
};

export const sendMail = async (to: string, name: MailName, vars: Record<string, string>) => {
  const mailer = await getMailer();
  if (!mailer) {
    console.warn(`[mail] skipped ${name} to ${to}: SMTP is not configured`);
    return { sent: false };
  }

  await deliverMail(mailer, { to, ...renderMail(name, vars) });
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

  if (!config.password) {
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

  const template = mailTemplates.smtpTest({ fromEmail: config.fromEmail });
  await transporter.sendMail({
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to,
    subject: template.subject,
    html: template.html,
  });

  return { sent: true };
};
