import { Prisma, prisma } from "../../lib/prisma.js";
import { buildColorScheme, COLOR_PRESETS } from "../../lib/colors.js";
import { slugify } from "../../lib/crypto.js";
import { signAuthToken } from "../../lib/jwt.js";
import { hashPassword } from "../../lib/password.js";
import { seedOrgRoles } from "../../lib/permissions.js";
import { resolveEnabledModules } from "../registry.js";
import { provisionMembership } from "../employees/provision.js";
import { ensureDefaultCompany } from "../organization/company.provision.js";
import { SIGNUP_MESSAGES, validateSignup } from "./register.validation.js";
import { serializeUser } from "./serialize-user.js";

export type RegisterFailure = {
  status: number;
  code: string;
  message: string;
  field?: "email" | "password" | "organizationName";
};

export type RegisterSuccess = {
  token: string;
  user: ReturnType<typeof serializeUser>;
};

const uniqueTarget = (error: Prisma.PrismaClientKnownRequestError) => {
  const target = error.meta?.target;
  if (Array.isArray(target)) {
    return target.map(String).join(",");
  }
  return typeof target === "string" ? target : "";
};

const uniqueOrgSlug = async (tx: Prisma.TransactionClient, name: string) => {
  const base = slugify(name) || "org";
  let slug = base;
  let attempt = 0;
  while (await tx.organization.findFirst({ where: { OR: [{ slug }, { subdomain: slug }] } })) {
    attempt += 1;
    slug = `${base.slice(0, 40)}-${attempt}`;
  }
  return slug;
};

export const registerAdmin = async (input: unknown): Promise<RegisterSuccess | RegisterFailure> => {
  const parsed = validateSignup({
    email: input && typeof input === "object" ? (input as { email?: unknown }).email : undefined,
    password:
      input && typeof input === "object" ? (input as { password?: unknown }).password : undefined,
    organizationName:
      input && typeof input === "object"
        ? (input as { organizationName?: unknown }).organizationName
        : undefined,
  });

  if (parsed.errors[0]) {
    return {
      status: 400,
      code: "validation_error",
      message: parsed.errors[0].message,
      field: parsed.errors[0].field,
    };
  }

  const { email, password, organizationName } = parsed.values;

  const [existingUser, existingOrg] = await Promise.all([
    prisma.user.findUnique({ where: { email }, select: { id: true } }),
    // MySQL utf8mb4_unicode/ai_ci makes this case-insensitive; keep findFirst for clarity.
    prisma.organization.findFirst({
      where: { name: organizationName },
      select: { id: true },
    }),
  ]);

  if (existingUser) {
    return {
      status: 409,
      code: "duplicate_email",
      message: SIGNUP_MESSAGES.emailExists,
      field: "email",
    };
  }
  if (existingOrg) {
    return {
      status: 409,
      code: "duplicate_organization",
      message: SIGNUP_MESSAGES.orgExists,
      field: "organizationName",
    };
  }

  const passwordHash = await hashPassword(password);
  const colorScheme = buildColorScheme(
    COLOR_PRESETS[0]?.values ?? { primary: "#0f766e", secondary: "#0284c7", accent: "#36d399" },
  );
  const modules = resolveEnabledModules();

  try {
    const user = await prisma.$transaction(async (tx) => {
      const createdUser = await tx.user.create({
        data: {
          email,
          passwordHash,
          firstName: "Admin",
          lastName: "",
          emailVerified: false,
          colorScheme: colorScheme as Prisma.InputJsonValue,
        },
      });

      const slug = await uniqueOrgSlug(tx, organizationName);
      const organization = await tx.organization.create({
        data: {
          name: organizationName,
          slug,
          subdomain: slug,
          colorScheme: colorScheme as Prisma.InputJsonValue,
          passwordLoginEnabled: true,
          googleLoginEnabled: false,
          onboardingComplete: false,
          createdByUserId: createdUser.id,
          modules: {
            create: modules.map((module) => ({
              moduleId: module.id,
              enabled: true,
              employeeAccess: module.employeeDefault,
            })),
          },
        },
      });

      await seedOrgRoles(tx, organization.id);
      await ensureDefaultCompany(tx, {
        organizationId: organization.id,
        name: organizationName,
        createdByUserId: createdUser.id,
      });
      await provisionMembership(tx, {
        userId: createdUser.id,
        organizationId: organization.id,
        roleSlug: "org_admin",
      });

      return tx.user.findUniqueOrThrow({
        where: { id: createdUser.id },
        include: { memberships: { include: { organization: true } } },
      });
    });

    const token = signAuthToken({
      sub: user.id,
      email: user.email,
      isPlatformSuperadmin: user.isPlatformSuperadmin,
    });

    return { token, user: serializeUser(user) };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const target = uniqueTarget(error);
      if (target.includes("email")) {
        return {
          status: 409,
          code: "duplicate_email",
          message: SIGNUP_MESSAGES.emailExists,
          field: "email",
        };
      }
      if (target.includes("name")) {
        return {
          status: 409,
          code: "duplicate_organization",
          message: SIGNUP_MESSAGES.orgExists,
          field: "organizationName",
        };
      }
    }
    throw error;
  }
};
