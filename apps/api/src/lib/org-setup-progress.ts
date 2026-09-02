import { prisma } from "./prisma.js";
import { countryByCode, matchState, resolveCountryCode } from "./countries.js";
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
  missingFields?: string[];
};

export type OrgSetupProgress = {
  complete: boolean;
  completedCount: number;
  totalCount: number;
  nextStep: SetupProgressStep | null;
  steps: SetupProgressStep[];
};

type OrgAddressFields = {
  country?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  postalCode?: string | null;
};

type RegisteredOfficeRow = {
  addressLine: string;
  country: string;
  state: string | null;
  city: string | null;
};

export const evaluateEntitySetup = (input: {
  companyName: string | null | undefined;
  logoUrl: string | null | undefined;
  registeredOffice: RegisteredOfficeRow | null | undefined;
  orgAddress: OrgAddressFields | null | undefined;
}) => {
  const missing: string[] = [];

  if (!input.companyName?.trim()) {
    missing.push("Company name");
  }
  if (!input.logoUrl?.trim()) {
    missing.push("Company logo");
  }

  const registered = input.registeredOffice;
  const org = input.orgAddress;
  const addressLine = registered?.addressLine?.trim() || org?.addressLine1?.trim() || "";
  const city = registered?.city?.trim() || org?.city?.trim() || "";
  const countryCode =
    resolveCountryCode(registered?.country) ||
    resolveCountryCode(org?.country) ||
    (registered?.country && countryByCode(registered.country) ? registered.country : null);

  if (!addressLine) {
    missing.push("Registered office address");
  }
  if (!city) {
    missing.push("Registered office city");
  }
  if (!countryCode) {
    missing.push("Registered office country");
  }

  const countryDef = countryCode ? countryByCode(countryCode) : undefined;
  const state = registered?.state?.trim() || null;
  if (countryDef?.states?.length) {
    if (!state) {
      missing.push("Registered office state");
    } else if (!matchState(countryCode!, state)) {
      missing.push("Registered office state");
    }
  }

  return { complete: missing.length === 0, missingFields: missing };
};

const hasOrgRegisteredOffice = (org: OrgAddressFields | null | undefined) =>
  Boolean(org?.country?.trim() && org?.addressLine1?.trim());

const departmentStepCopy = (signals: {
  departmentCount: number;
  jobPositionCount: number;
  jobRoleCount: number;
}) => {
  if (signals.departmentCount === 0) {
    return {
      title: "Create departments",
      description: "Add at least one department under Structure.",
    };
  }
  if (signals.jobPositionCount === 0) {
    return {
      title: "Add job positions",
      description:
        "Add a job position under Structure. Roles sit on a position within a department.",
    };
  }
  if (signals.jobRoleCount === 0) {
    return {
      title: "Create job roles",
      description: "Add at least one job role. Invites need a role to assign.",
    };
  }
  return {
    title: "Create departments and job roles",
    description:
      "Add at least one department, a job position under Structure, and a job role under Job roles.",
  };
};

const consecutiveCompletedCount = (steps: Array<{ complete: boolean }>) => {
  let count = 0;
  for (const step of steps) {
    if (!step.complete) {
      break;
    }
    count++;
  }
  return count;
};

export const loadOrgSetupSignals = async (organizationId: string) => {
  const [
    org,
    company,
    departmentCount,
    jobPositionCount,
    jobRoleCount,
    nonAdminMembers,
    nonAdminInvites,
  ] = await Promise.all([
    prisma.organization.findUnique({
      where: { id: organizationId },
      select: {
        onboardingComplete: true,
        setupAccessReviewedAt: true,
        legalName: true,
        logoUrl: true,
        country: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        postalCode: true,
      },
    }),
    prisma.company.findFirst({
      where: { organizationId, status: "ACTIVE" },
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
    prisma.designation.count({ where: { organizationId } }),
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

  const registeredOffice = company?.addresses[0] ?? null;
  const entityStatus = evaluateEntitySetup({
    companyName: company?.name || org?.legalName,
    logoUrl: company?.logoUrl || org?.logoUrl,
    registeredOffice: registeredOffice
      ? {
          addressLine: registeredOffice.addressLine,
          country: registeredOffice.country,
          state: registeredOffice.state,
          city: registeredOffice.city,
        }
      : null,
    orgAddress: org,
  });

  return {
    onboardingComplete: org?.onboardingComplete ?? false,
    entityComplete: entityStatus.complete,
    entityMissingFields: entityStatus.missingFields,
    departmentCount,
    jobPositionCount,
    jobRoleCount,
    accessReviewed: Boolean(org?.setupAccessReviewedAt),
    nonAdminOnboarded: nonAdminMembers + nonAdminInvites > 0,
  };
};

export const buildOrgSetupProgress = (signals: {
  onboardingComplete: boolean;
  entityComplete: boolean;
  entityMissingFields: string[];
  departmentCount: number;
  jobPositionCount: number;
  jobRoleCount: number;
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
      missingFields: signals.entityComplete ? undefined : signals.entityMissingFields,
    },
    {
      id: "departments",
      order: 2,
      ...departmentStepCopy(signals),
      complete:
        signals.departmentCount > 0 && signals.jobPositionCount > 0 && signals.jobRoleCount > 0,
      href: "/app/structure",
    },
    {
      id: "access_reviewed",
      order: 3,
      title: "Review job role access",
      description: "Open Access and confirm what each job role can do before you invite anyone.",
      complete: signals.accessReviewed,
      href: "/app/access",
    },
    {
      id: "non_admin_member",
      order: 4,
      title: "Invite your first team member",
      description:
        "Send an invite with a job role. What they can open comes from that role's access.",
      complete: signals.nonAdminOnboarded,
      href: "/app/people",
    },
  ];

  const completedCount = consecutiveCompletedCount(rawSteps);
  const nextRaw = rawSteps.find((step) => !step.complete) ?? null;
  const steps: SetupProgressStep[] = rawSteps.map((step) => ({
    ...step,
    locked: !step.complete && step.id !== nextRaw?.id,
  }));
  const nextStep = nextRaw ? (steps.find((step) => step.id === nextRaw.id) ?? null) : null;

  return {
    complete: rawSteps.every((step) => step.complete),
    completedCount,
    totalCount: steps.length,
    nextStep,
    steps,
  };
};

export const getOrgSetupProgress = async (organizationId: string) => {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: {
      onboardingComplete: true,
      legalName: true,
      logoUrl: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      country: true,
      postalCode: true,
    },
  });

  if (org?.onboardingComplete && hasOrgRegisteredOffice(org)) {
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
  }

  const signals = await loadOrgSetupSignals(organizationId);
  return buildOrgSetupProgress(signals);
};

export const setupPriorInviteStepsComplete = (signals: {
  onboardingComplete: boolean;
  entityComplete: boolean;
  departmentCount: number;
  jobPositionCount: number;
  jobRoleCount: number;
  accessReviewed: boolean;
}) => {
  if (!signals.onboardingComplete) {
    return false;
  }
  return (
    signals.entityComplete &&
    signals.departmentCount > 0 &&
    signals.jobPositionCount > 0 &&
    signals.jobRoleCount > 0 &&
    signals.accessReviewed
  );
};

export const markOrgAccessReviewed = async (organizationId: string) => {
  const signals = await loadOrgSetupSignals(organizationId);
  if (
    !signals.entityComplete ||
    signals.departmentCount === 0 ||
    signals.jobPositionCount === 0 ||
    signals.jobRoleCount === 0
  ) {
    throw new Error(
      "Complete the legal entity, create a department, add a job position, and create at least one job role before reviewing access.",
    );
  }
  await prisma.organization.update({
    where: { id: organizationId },
    data: { setupAccessReviewedAt: new Date() },
  });
};
