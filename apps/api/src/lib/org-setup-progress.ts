import { prisma } from "./prisma.js";
import { syncPrimaryCompanyFromOrgProfile } from "../modules/organization/company.provision.js";

export const SETUP_STEP_IDS = [
  "entity_registered_office",
  "departments",
  "access_reviewed",
  "non_admin_member",
] as const;

export type SetupStepId = (typeof SETUP_STEP_IDS)[number];

export type SetupProgressStep = {
  id: SetupStepId;
  order: number;
  title: string;
  description: string;
  complete: boolean;
  locked: boolean;
  href: string;
};

export type OrgSetupProgress = {
  complete: boolean;
  completedCount: number;
  totalCount: number;
  nextStep: SetupProgressStep | null;
  steps: SetupProgressStep[];
};

const hasRegisteredOffice = (
  address: {
    addressLine: string;
    country: string;
  } | null,
) => Boolean(address?.country?.trim() && address?.addressLine?.trim());

export const loadOrgSetupSignals = async (organizationId: string) => {
  const [org, company, departmentCount, jobPositionCount, nonAdminMembers, nonAdminInvites] =
    await Promise.all([
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: { onboardingComplete: true, setupAccessReviewedAt: true },
      }),
      prisma.company.findFirst({
        where: { organizationId },
        orderBy: { createdAt: "asc" },
        include: {
          addresses: {
            where: { addressType: "REGISTERED_OFFICE" },
            take: 1,
          },
        },
      }),
      prisma.department.count({ where: { organizationId } }),
      prisma.jobPosition.count({ where: { organizationId } }),
      prisma.membership.count({
        where: { organizationId, roleSlug: { not: "org_admin" } },
      }),
      prisma.invite.count({
        where: {
          organizationId,
          roleSlug: { not: "org_admin" },
          acceptedAt: null,
          expiresAt: { gt: new Date() },
        },
      }),
    ]);

  return {
    onboardingComplete: org?.onboardingComplete ?? false,
    entityComplete: hasRegisteredOffice(company?.addresses[0] ?? null),
    departmentCount,
    jobPositionCount,
    accessReviewed: Boolean(org?.setupAccessReviewedAt),
    nonAdminOnboarded: nonAdminMembers + nonAdminInvites > 0,
  };
};

export const buildOrgSetupProgress = (signals: {
  onboardingComplete: boolean;
  entityComplete: boolean;
  departmentCount: number;
  jobPositionCount: number;
  accessReviewed: boolean;
  nonAdminOnboarded: boolean;
}): OrgSetupProgress => {
  if (!signals.onboardingComplete) {
    return {
      complete: false,
      completedCount: 0,
      totalCount: SETUP_STEP_IDS.length,
      nextStep: null,
      steps: [],
    };
  }

  const rawSteps: Omit<SetupProgressStep, "locked">[] = [
    {
      id: "entity_registered_office",
      order: 1,
      title: "Complete the legal entity",
      description:
        "Confirm the default company and fill registered office (country and address). Payroll and contracts attach here.",
      complete: signals.entityComplete,
      href: "/app/company",
    },
    {
      id: "departments",
      order: 2,
      title: "Create departments",
      description:
        "Add at least one team (for example HR or Engineering). Invites cannot start without a department.",
      complete: signals.departmentCount > 0,
      href: "/app/structure",
    },
    {
      id: "access_reviewed",
      order: 3,
      title: "Review job position access",
      description:
        "Open Access and confirm what each job position can do before you invite anyone.",
      complete: signals.accessReviewed,
      href: "/app/access",
    },
    {
      id: "non_admin_member",
      order: 4,
      title: "Invite your first team member",
      description:
        "Send an invite with a job position. What they can open comes from that position's access.",
      complete: signals.nonAdminOnboarded,
      href: "/app/people",
    },
  ];

  const completedCount = rawSteps.filter((step) => step.complete).length;
  const nextStep = rawSteps.find((step) => !step.complete) ?? null;
  const steps: SetupProgressStep[] = rawSteps.map((step) => ({
    ...step,
    locked: !step.complete && step.id !== nextStep?.id,
  }));

  return {
    complete: completedCount === steps.length,
    completedCount,
    totalCount: steps.length,
    nextStep: nextStep ? (steps.find((step) => step.id === nextStep.id) ?? null) : null,
    steps,
  };
};

export const getOrgSetupProgress = async (organizationId: string) => {
  let signals = await loadOrgSetupSignals(organizationId);
  if (signals.onboardingComplete && !signals.entityComplete) {
    const org = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        legalName: true,
        logoUrl: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        country: true,
        postalCode: true,
      },
    });
    if (org?.country?.trim() && org.addressLine1?.trim()) {
      await syncPrimaryCompanyFromOrgProfile(prisma, {
        organizationId,
        legalName: org.legalName,
        logoUrl: org.logoUrl,
        addressLine1: org.addressLine1,
        addressLine2: org.addressLine2,
        city: org.city,
        country: org.country,
        postalCode: org.postalCode,
      });
      signals = await loadOrgSetupSignals(organizationId);
    }
  }
  return buildOrgSetupProgress(signals);
};

export const setupPriorInviteStepsComplete = (signals: {
  onboardingComplete: boolean;
  entityComplete: boolean;
  departmentCount: number;
  jobPositionCount: number;
  accessReviewed: boolean;
}) => {
  if (!signals.onboardingComplete) {
    return false;
  }
  return (
    signals.entityComplete &&
    signals.departmentCount > 0 &&
    signals.jobPositionCount > 0 &&
    signals.accessReviewed
  );
};

export const markOrgAccessReviewed = async (organizationId: string) => {
  const signals = await loadOrgSetupSignals(organizationId);
  if (!signals.entityComplete || signals.departmentCount === 0 || signals.jobPositionCount === 0) {
    throw new Error(
      "Complete the legal entity, create a department, and add a job position before reviewing access.",
    );
  }
  await prisma.organization.update({
    where: { id: organizationId },
    data: { setupAccessReviewedAt: new Date() },
  });
};
