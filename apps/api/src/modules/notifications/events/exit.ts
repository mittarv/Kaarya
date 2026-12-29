import {
  loadMemberRecipient,
  resolveSubjectAudience,
} from "../../../lib/notification-recipients.js";
import { prisma } from "../../../lib/prisma.js";
import { notifyAfter, notifySafely } from "../notification.service.js";
import { formatDay, personName, withNote } from "./format.js";

type ExitCaseNotice = {
  id: string;
  organizationId: string;
  membershipId: string;
  status: string;
  lastWorkingDay?: Date | null;
  membership?: {
    user: { firstName: string; lastName: string; email: string } | null;
  } | null;
};

type Actor = { membershipId: string | null; name: string | null };

const OPS_LINK = "people?tab=exit";
const EMPLOYEE_LINK = "exit";

const lastDay = (exitCase: ExitCaseNotice) =>
  exitCase.lastWorkingDay ? `Last working day: ${formatDay(exitCase.lastWorkingDay)}.` : "";

export const notifyResignationSubmitted = (exitCase: ExitCaseNotice) =>
  notifyAfter("exit.submitted", async () => {
    const audience = await resolveSubjectAudience(prisma, {
      organizationId: exitCase.organizationId,
      subjectMembershipId: exitCase.membershipId,
      permissions: ["exit.acknowledge"],
    });
    const canAct = audience.filter(
      (recipient) => recipient.reason === "admin" || recipient.permissions.length > 0,
    );
    const fyi = audience.filter((recipient) => !canAct.includes(recipient));
    const employeeName = personName(exitCase.membership?.user);
    const base = {
      organizationId: exitCase.organizationId,
      type: "exit.submitted",
      eventKey: `exit.submitted:${exitCase.id}`,
      actorMembershipId: exitCase.membershipId,
      entityType: "exit_case",
      entityId: exitCase.id,
    };
    const body = exitCase.lastWorkingDay
      ? `Proposed last working day: ${formatDay(exitCase.lastWorkingDay)}. Awaiting acknowledgement.`
      : "Awaiting acknowledgement.";
    const emailVars = {
      badge: "VOLUNTARY EXIT",
      heading: "Voluntary Exit Request",
      employeeName,
      lastWorkingDay: exitCase.lastWorkingDay ? formatDay(exitCase.lastWorkingDay) : "",
    };
    await notifySafely({
      ...base,
      linkPath: OPS_LINK,
      recipients: canAct,
      emailTemplate: "requestPending",
      emailVars: {
        ...emailVars,
        description: `${employeeName} has submitted a voluntary exit request. Please review and acknowledge it.`,
        footnote: "This notification has been sent to you for review and necessary action.",
      },
      content: () => ({
        title: `${employeeName} submitted a Voluntary Exit request`,
        body,
        ctaLabel: "Review Voluntary Exit",
      }),
    });
    await notifySafely({
      ...base,
      linkPath: null,
      recipients: fyi,
      emailTemplate: "requestPending",
      emailVars: {
        ...emailVars,
        description: `${employeeName} has submitted a voluntary exit request. This is for your information.`,
        ctaUrl: "",
      },
      content: () => ({ title: `${employeeName} submitted a Voluntary Exit request`, body }),
    });
  });

const EMPLOYEE_STAGE_TITLES: Partial<Record<string, string>> = {
  acknowledged: "Your exit request was acknowledged",
  notice: "Your notice period has started",
  clearance: "Exit clearance has started",
  settlement: "Your final settlement is in progress",
  closed: "Your exit is complete",
};

/** Keeps the employee informed as HR moves their exit case forward. */
export const notifyExitStage = (exitCase: ExitCaseNotice, actor: Actor, note?: string | null) =>
  notifyAfter(`exit.${exitCase.status}`, async () => {
    const title = EMPLOYEE_STAGE_TITLES[exitCase.status];
    if (!title) return;
    const employee = await loadMemberRecipient(
      prisma,
      exitCase.organizationId,
      exitCase.membershipId,
    );
    if (!employee) return;
    await notifySafely({
      organizationId: exitCase.organizationId,
      type: `exit.${exitCase.status}`,
      eventKey: `exit.${exitCase.status}:${exitCase.id}`,
      actorMembershipId: actor.membershipId,
      entityType: "exit_case",
      entityId: exitCase.id,
      linkPath: EMPLOYEE_LINK,
      recipients: [employee],
      email: () => exitCase.status === "acknowledged" || exitCase.status === "closed",
      emailTemplate: "requestApproved",
      emailVars: {
        badge: "VOLUNTARY EXIT",
        heading:
          exitCase.status === "closed" ? "Your Exit Is Complete" : "Exit Request Acknowledged",
        description: `${title}. View the details below.`,
        lastWorkingDay: exitCase.lastWorkingDay ? formatDay(exitCase.lastWorkingDay) : "",
      },
      content: () => ({
        title,
        body: withNote(
          `${lastDay(exitCase)}${actor.name ? ` Updated by ${actor.name}.` : ""}`.trim(),
          "Note",
          note,
        ),
        ctaLabel: "View exit details",
      }),
    });
  });

export const notifyOffboardingStarted = (exitCase: ExitCaseNotice, actor: Actor) =>
  notifyAfter("exit.offboarding_started", async () => {
    const employee = await loadMemberRecipient(
      prisma,
      exitCase.organizationId,
      exitCase.membershipId,
    );
    if (!employee) return;
    await notifySafely({
      organizationId: exitCase.organizationId,
      type: "exit.offboarding_started",
      eventKey: `exit.offboarding_started:${exitCase.id}`,
      actorMembershipId: actor.membershipId,
      entityType: "exit_case",
      entityId: exitCase.id,
      linkPath: EMPLOYEE_LINK,
      recipients: [employee],
      content: () => ({
        title: "Your offboarding has started",
        body: `${lastDay(exitCase)}${actor.name ? ` Started by ${actor.name}.` : ""}`.trim(),
        ctaLabel: "View exit details",
      }),
    });
  });
