import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { sendMail } from "./mailer.js";
import type { mailTemplates } from "./templates.js";

type MailName = keyof typeof mailTemplates;

export const notifyUser = async (input: {
  organizationId: string;
  userId: string;
  title: string;
  body: string;
  email?: string | null;
  mail?: { name: MailName; vars: Record<string, string> };
}) => {
  await prisma.appNotification.create({
    data: {
      organizationId: input.organizationId,
      userId: input.userId,
      title: input.title,
      body: input.body,
    },
  });
  if (input.email && input.mail) {
    try {
      await sendMail(input.email, input.mail.name, input.mail.vars, {
        organizationId: input.organizationId,
      });
    } catch {
      // In-app notice still stands when mail is not configured.
    }
  }
};

const runInBatches = async <T>(items: T[], size: number, run: (item: T) => Promise<void>) => {
  for (let index = 0; index < items.length; index += size) {
    await Promise.all(items.slice(index, index + size).map((item) => run(item)));
  }
};

export const notifyEmployedMembers = async (input: {
  organizationId: string;
  title: string;
  body: string;
  mail?: { name: MailName; vars: Record<string, string> };
}) => {
  const members = await prisma.membership.findMany({
    where: {
      organizationId: input.organizationId,
      isEmployed: true,
      employmentStatus: "active",
    },
    select: { userId: true, user: { select: { email: true, firstName: true } } },
  });
  await runInBatches(members, 25, (member) =>
    notifyUser({
      organizationId: input.organizationId,
      userId: member.userId,
      title: input.title,
      body: input.body,
      email: member.user.email,
      mail: input.mail
        ? {
            name: input.mail.name,
            vars: { ...input.mail.vars, firstName: member.user.firstName || "there" },
          }
        : undefined,
    }),
  );
};

/** Email and in-app notice for a published policy. Omit organizationId to cover every active entity. */
export const notifyPolicyPublished = async (input: {
  organizationId?: string;
  policyTitle: string;
}) => {
  const orgs = await prisma.organization.findMany({
    where: input.organizationId ? { id: input.organizationId } : { status: "ACTIVE" },
    select: { id: true, name: true },
  });
  await runInBatches(orgs, 1, (org) =>
    notifyEmployedMembers({
      organizationId: org.id,
      title: `Policy published: ${input.policyTitle}`,
      body: `${input.policyTitle} is now published.`,
      mail: {
        name: "policyPublished",
        vars: {
          orgName: org.name,
          policyTitle: input.policyTitle,
          appUrl: env.appUrl,
        },
      },
    }),
  );
};

export const notifyOrgAdmins = async (input: {
  organizationId: string;
  title: string;
  body: string;
  mail?: { name: MailName; vars: Record<string, string> };
}) => {
  const admins = await prisma.membership.findMany({
    where: { organizationId: input.organizationId, roleSlug: "org_admin" },
    select: { userId: true, user: { select: { email: true, firstName: true } } },
  });
  await Promise.all(
    admins.map((admin) =>
      notifyUser({
        organizationId: input.organizationId,
        userId: admin.userId,
        title: input.title,
        body: input.body,
        email: admin.user.email,
        mail: input.mail
          ? {
              name: input.mail.name,
              vars: { ...input.mail.vars, firstName: admin.user.firstName || "there" },
            }
          : undefined,
      }),
    ),
  );
};
