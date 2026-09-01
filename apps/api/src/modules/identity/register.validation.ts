export const SIGNUP_LIMITS = {
  emailMax: 254,
  passwordMin: 8,
  orgNameMin: 2,
  orgNameMax: 100,
} as const;

export const SIGNUP_MESSAGES = {
  emailInvalid: "Enter a valid email address",
  emailExists: "An account with this email already exists.",
  passwordShort: "Password must meet all requirements below",
  orgRequired: "Organization name is required",
  orgShort: "Organization name must be at least 2 characters",
  orgLong: "Organization name must be 100 characters or fewer",
  orgInvalid: "Organization name can include letters, numbers, spaces, and - & . ,",
  orgExists: "Organization name already exists.",
  generic: "Something went wrong. Please try again.",
  rateLimited: "Too many attempts. Please try again in a few minutes.",
} as const;

export type SignupField = "email" | "password" | "organizationName";

export type SignupFieldError = {
  field: SignupField;
  message: string;
};

export type SignupInput = {
  email: unknown;
  password: unknown;
  organizationName: unknown;
};

export type ValidSignup = {
  email: string;
  password: string;
  organizationName: string;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ORG_NAME_RE = /^[\p{L}\p{N}\s\-&.,]+$/u;

const asString = (value: unknown) => (typeof value === "string" ? value : "");
const PASSWORD_HAS_UPPER = /[A-Z]/;
const PASSWORD_HAS_LOWER = /[a-z]/;
const PASSWORD_HAS_NUMBER_OR_SYMBOL = /[0-9]|[^A-Za-z0-9]/;

const passwordMeetsRules = (password: string) =>
  password.length >= SIGNUP_LIMITS.passwordMin &&
  PASSWORD_HAS_UPPER.test(password) &&
  PASSWORD_HAS_LOWER.test(password) &&
  PASSWORD_HAS_NUMBER_OR_SYMBOL.test(password);

export { passwordMeetsRules };

export const normalizeEmail = (value: string) => value.trim().toLowerCase();

export const normalizeOrganizationName = (value: string) => value.trim().replace(/\s+/g, " ");

export const validateSignup = (
  input: SignupInput,
): { errors: SignupFieldError[]; values: ValidSignup } => {
  const emailRaw = asString(input.email);
  const password = asString(input.password);
  const organizationRaw = asString(input.organizationName);
  const errors: SignupFieldError[] = [];

  const email = normalizeEmail(emailRaw);
  if (!email || email.length > SIGNUP_LIMITS.emailMax || !EMAIL_RE.test(email)) {
    errors.push({ field: "email", message: SIGNUP_MESSAGES.emailInvalid });
  }

  if (!passwordMeetsRules(password)) {
    errors.push({ field: "password", message: SIGNUP_MESSAGES.passwordShort });
  }

  const organizationName = normalizeOrganizationName(organizationRaw);
  if (!organizationName) {
    errors.push({ field: "organizationName", message: SIGNUP_MESSAGES.orgRequired });
  } else if (organizationName.length < SIGNUP_LIMITS.orgNameMin) {
    errors.push({ field: "organizationName", message: SIGNUP_MESSAGES.orgShort });
  } else if (organizationName.length > SIGNUP_LIMITS.orgNameMax) {
    errors.push({ field: "organizationName", message: SIGNUP_MESSAGES.orgLong });
  } else if (!ORG_NAME_RE.test(organizationName)) {
    errors.push({ field: "organizationName", message: SIGNUP_MESSAGES.orgInvalid });
  }

  return {
    errors,
    values: { email, password, organizationName },
  };
};
