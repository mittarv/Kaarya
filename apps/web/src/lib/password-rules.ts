export type PasswordRule = {
  id: string;
  label: string;
  test: (password: string) => boolean;
};

export const PASSWORD_RULES: PasswordRule[] = [
  {
    id: "length",
    label: "At least 8 characters",
    test: (password) => password.length >= 8,
  },
  {
    id: "upper",
    label: "One uppercase letter",
    test: (password) => /[A-Z]/.test(password),
  },
  {
    id: "lower",
    label: "One lowercase letter",
    test: (password) => /[a-z]/.test(password),
  },
  {
    id: "symbol",
    label: "One number or symbol",
    test: (password) => /[0-9]|[^A-Za-z0-9]/.test(password),
  },
];

export const passwordRuleState = (password: string) =>
  PASSWORD_RULES.map((rule) => ({ ...rule, met: rule.test(password) }));

export const passwordMeetsAllRules = (password: string) =>
  PASSWORD_RULES.every((rule) => rule.test(password));
