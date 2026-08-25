import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { mailTemplates } from "./templates.js";

type MailName = keyof typeof mailTemplates;

const fromEnv = () =>
  env.smtp.user && env.smtp.pass
    ? {
        host: env.smtp.host,
        port: env.smtp.port,
        username: env.smtp.user,
        password: env.smtp.pass,
        fromEmail: env.smtp.fromEmail || env.smtp.user,
        fromName: env.smtp.fromName,
      }
    : null;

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

const createTransport = async (): Promise<Transporter | null> => {
  const config = await getSmtpConfig();
  if (!config) {
    return null;
  }

  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.port === 465,
    auth: {
      user: config.username,
      pass: config.password,
    },
  });
};

export const sendMail = async (to: string, name: MailName, vars: Record<string, string>) => {
  const config = await getSmtpConfig();
  const transporter = await createTransport();
  if (!config || !transporter) {
    console.warn(`[mail] skipped ${name} to ${to}: SMTP is not configured`);
    return { sent: false };
  }

  const template = mailTemplates[name](vars);
  await transporter.sendMail({
    from: `"${config.fromName}" <${config.fromEmail}>`,
    to,
    subject: template.subject,
    html: template.html,
  });
  return { sent: true };
};
