import { prisma } from "./prisma.js";

export type SensitivityLevel = "standard" | "sensitive" | "highly_sensitive";
export type MaskPattern = "full" | "last4" | "phone" | "email" | "firstN";

export type FieldCatalogEntry = {
  key: string;
  label: string;
  category: "personal" | "financial" | "identity" | "employment";
  defaultSensitive: boolean;
  defaultLevel: SensitivityLevel;
  defaultPattern: MaskPattern;
  defaultMaskFirstN?: number;
  defaultRevealRequiresReason: boolean;
  custom?: boolean;
};

export const SENSITIVITY_LEVELS: Array<{ value: SensitivityLevel; label: string }> = [
  { value: "standard", label: "Standard" },
  { value: "sensitive", label: "Sensitive" },
  { value: "highly_sensitive", label: "Highly sensitive" },
];

export const FIELD_SENSITIVITY_CATALOG: FieldCatalogEntry[] = [
  {
    key: "phone",
    label: "Phone",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "phone",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.personalEmail",
    label: "Personal email",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "email",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.dateOfBirth",
    label: "Date of birth",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "full",
    defaultRevealRequiresReason: true,
  },
  {
    key: "profile.addressLine1",
    label: "Address line 1",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "full",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.addressLine2",
    label: "Address line 2",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "full",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.city",
    label: "City",
    category: "personal",
    defaultSensitive: false,
    defaultLevel: "standard",
    defaultPattern: "full",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.state",
    label: "State",
    category: "personal",
    defaultSensitive: false,
    defaultLevel: "standard",
    defaultPattern: "full",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.postalCode",
    label: "Postal code",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.emergencyContactPhone",
    label: "Emergency contact phone",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "phone",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.emergencyContactName",
    label: "Emergency contact name",
    category: "personal",
    defaultSensitive: false,
    defaultLevel: "standard",
    defaultPattern: "full",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.alternatePhone",
    label: "Alternate phone",
    category: "personal",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "phone",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.bankAccountNumber",
    label: "Bank account number",
    category: "financial",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: true,
  },
  {
    key: "profile.bankCode",
    label: "Bank code / IFSC",
    category: "financial",
    defaultSensitive: true,
    defaultLevel: "sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: false,
  },
  {
    key: "profile.governmentId",
    label: "Identity document number",
    category: "identity",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: true,
  },
  {
    key: "profile.taxIdentifier",
    label: "PAN / tax identifier",
    category: "identity",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: true,
  },
  {
    key: "profile.uan",
    label: "UAN",
    category: "identity",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: true,
  },
  {
    key: "profile.pfNumber",
    label: "PF number",
    category: "identity",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: true,
  },
  {
    key: "profile.esicNumber",
    label: "ESIC number",
    category: "identity",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "last4",
    defaultRevealRequiresReason: true,
  },
  {
    key: "salaryGrade",
    label: "Salary grade",
    category: "employment",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "full",
    defaultRevealRequiresReason: true,
  },
  {
    key: "compensation.annualCtc",
    label: "Annual CTC",
    category: "financial",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "full",
    defaultRevealRequiresReason: true,
  },
  {
    key: "compensation.componentAmount",
    label: "Salary component amount",
    category: "financial",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "full",
    defaultRevealRequiresReason: true,
  },
  {
    key: "compensation.breakdown",
    label: "CTC breakdown",
    category: "financial",
    defaultSensitive: true,
    defaultLevel: "highly_sensitive",
    defaultPattern: "full",
    defaultRevealRequiresReason: true,
  },
];

const catalogByKey = new Map(FIELD_SENSITIVITY_CATALOG.map((row) => [row.key, row]));

export type ResolvedFieldPolicy = {
  key: string;
  label: string;
  sensitive: boolean;
  sensitivityLevel: SensitivityLevel;
  maskPattern: MaskPattern;
  maskFirstN: number | null;
  revealRequiresReason: boolean;
  custom?: boolean;
};

export type ProtectedField = {
  key: string;
  label: string;
  value: string | null;
  masked: boolean;
  maskedValue: string | null;
  sensitivityLevel: SensitivityLevel;
  revealRequiresReason: boolean;
};

export const customFieldKey = (fieldKey: string) => `custom.${fieldKey}`;

export const parseCustomFieldKey = (key: string) =>
  key.startsWith("custom.") ? key.slice("custom.".length) : null;

export const maskValue = (
  value: string | null | undefined,
  pattern: MaskPattern,
  maskFirstN?: number | null,
) => {
  if (!value?.trim()) {
    return value ?? null;
  }
  const raw = value.trim();
  if (pattern === "full") {
    return "*".repeat(Math.min(raw.length, 12));
  }
  if (pattern === "email") {
    const at = raw.indexOf("@");
    if (at <= 1) {
      return "*".repeat(Math.min(raw.length, 8));
    }
    return `${raw.slice(0, 1)}${"*".repeat(Math.max(at - 2, 2))}${raw.slice(at - 1)}`;
  }
  if (pattern === "phone") {
    const digits = raw.replace(/\D/g, "");
    if (digits.length <= 4) {
      return "*".repeat(raw.length);
    }
    return `${"*".repeat(Math.max(raw.length - 4, 4))}${digits.slice(-4)}`;
  }
  if (pattern === "firstN") {
    const requested = Number(maskFirstN);
    const n = Number.isFinite(requested)
      ? Math.max(1, Math.min(Math.trunc(requested), Math.max(raw.length - 1, 1)))
      : Math.min(2, Math.max(raw.length - 1, 1));
    const visible = raw.slice(0, n);
    const hiddenCount = Math.max(raw.length - n, 1);
    return `${visible}${"*".repeat(hiddenCount)}`;
  }
  if (raw.length <= 4) {
    return "*".repeat(raw.length);
  }
  return `${"*".repeat(Math.max(raw.length - 4, 4))}${raw.slice(-4)}`;
};

const readPath = (record: Record<string, unknown>, path: string) => {
  if (path.startsWith("custom.")) {
    const custom = record.customFields;
    if (!custom || typeof custom !== "object") {
      return null;
    }
    const slug = path.slice("custom.".length);
    const value = (custom as Record<string, unknown>)[slug];
    return typeof value === "string" || value === null ? value : String(value);
  }
  const parts = path.split(".");
  let current: unknown = record;
  for (const part of parts) {
    if (!current || typeof current !== "object") {
      return null;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return typeof current === "string" || current === null ? current : String(current);
};

const writePath = (record: Record<string, unknown>, path: string, value: unknown) => {
  if (path.startsWith("custom.")) {
    const slug = path.slice("custom.".length);
    const existing = record.customFields;
    const custom =
      existing && typeof existing === "object" ? { ...(existing as Record<string, unknown>) } : {};
    custom[slug] = value;
    record.customFields = custom;
    return;
  }
  const parts = path.split(".");
  let current: Record<string, unknown> = record;
  for (let index = 0; index < parts.length - 1; index++) {
    const part = parts[index]!;
    const next = current[part];
    if (!next || typeof next !== "object") {
      current[part] = {};
    }
    current = current[part] as Record<string, unknown>;
  }
  current[parts[parts.length - 1]!] = value;
};

export const readFieldValue = (record: Record<string, unknown>, key: string) => {
  if (key === "salaryGrade" && record.salaryGrade && typeof record.salaryGrade === "object") {
    const grade = record.salaryGrade as Record<string, unknown>;
    return typeof grade.name === "string" ? grade.name : grade.name ? String(grade.name) : null;
  }
  const value = readPath(record, key);
  return value === null || value === undefined ? null : String(value);
};

export const getProtectedField = (
  record: Record<string, unknown>,
  policy: ResolvedFieldPolicy,
  options?: { revealedFields?: Set<string> },
): ProtectedField => {
  const raw = readFieldValue(record, policy.key);
  const revealed = options?.revealedFields?.has(policy.key);
  const shouldMask = policy.sensitive && !revealed;
  const maskedValue =
    shouldMask && raw ? maskValue(raw, policy.maskPattern, policy.maskFirstN) : raw;
  return {
    key: policy.key,
    label: policy.label,
    value: raw,
    masked: Boolean(shouldMask && raw),
    maskedValue,
    sensitivityLevel: policy.sensitivityLevel,
    revealRequiresReason: policy.revealRequiresReason,
  };
};

/** True when policy requires a reason and the provided reason is blank. */
export const revealReasonMissing = (requiresReason: boolean, reason: string | undefined | null) =>
  requiresReason && !reason?.trim();

export const loadCustomFieldDefinitions = async (organizationId: string) =>
  prisma.employeeCustomFieldDefinition.findMany({
    where: { organizationId },
    orderBy: { label: "asc" },
  });

export const loadFieldPolicies = async (organizationId: string): Promise<ResolvedFieldPolicy[]> => {
  const [overrides, customDefinitions] = await Promise.all([
    prisma.fieldSensitivitySetting.findMany({ where: { organizationId } }),
    loadCustomFieldDefinitions(organizationId),
  ]);
  const overrideByKey = new Map(overrides.map((row) => [row.fieldKey, row]));

  const builtIn = FIELD_SENSITIVITY_CATALOG.map((entry) => {
    const override = overrideByKey.get(entry.key);
    const level = (override?.sensitivityLevel as SensitivityLevel) || entry.defaultLevel;
    return {
      key: entry.key,
      label: entry.label,
      sensitive: override?.sensitive ?? entry.defaultSensitive,
      sensitivityLevel: level,
      maskPattern: (override?.maskPattern as MaskPattern) || entry.defaultPattern,
      maskFirstN: override?.maskFirstN ?? entry.defaultMaskFirstN ?? null,
      revealRequiresReason: override?.revealRequiresReason ?? entry.defaultRevealRequiresReason,
    };
  });

  const custom = customDefinitions.map((row) => {
    const key = customFieldKey(row.fieldKey);
    const override = overrideByKey.get(key);
    return {
      key,
      label: row.label,
      sensitive: override?.sensitive ?? row.defaultSensitive,
      sensitivityLevel:
        (override?.sensitivityLevel as SensitivityLevel) ||
        (row.sensitivityLevel as SensitivityLevel),
      maskPattern: (override?.maskPattern as MaskPattern) || (row.maskPattern as MaskPattern),
      maskFirstN: override?.maskFirstN ?? row.maskFirstN,
      revealRequiresReason: override?.revealRequiresReason ?? row.revealRequiresReason,
      custom: true,
    };
  });

  return [...builtIn, ...custom];
};

export const applyFieldMasking = (
  record: Record<string, unknown>,
  policies: ResolvedFieldPolicy[],
  options?: { revealedFields?: Set<string> },
) => {
  const maskedFields: string[] = [];
  for (const policy of policies) {
    if (!policy.sensitive || options?.revealedFields?.has(policy.key)) {
      continue;
    }
    const current = readFieldValue(record, policy.key);
    if (current === null || current === undefined || current === "") {
      continue;
    }
    if (
      policy.key === "salaryGrade" &&
      record.salaryGrade &&
      typeof record.salaryGrade === "object"
    ) {
      const grade = record.salaryGrade as Record<string, unknown>;
      grade.name = maskValue(String(grade.name ?? ""), policy.maskPattern, policy.maskFirstN);
      maskedFields.push(policy.key);
      continue;
    }
    writePath(
      record,
      policy.key,
      maskValue(String(current), policy.maskPattern, policy.maskFirstN),
    );
    maskedFields.push(policy.key);
  }
  return maskedFields;
};

export const protectFields = (
  record: Record<string, unknown>,
  policies: ResolvedFieldPolicy[],
  options?: { revealedFields?: Set<string> },
) => {
  const maskedFields = applyFieldMasking(record, policies, options);
  const fields = policies
    .filter((policy) => policy.sensitive)
    .map((policy) => getProtectedField(record, policy, options));
  return { record, maskedFields, fields };
};

export const catalogEntry = (key: string) => catalogByKey.get(key);

export const isSensitiveSearchField = (fieldKey: string) => {
  const entry = catalogByKey.get(fieldKey);
  return Boolean(entry?.defaultSensitive);
};

export const loadCustomFieldValues = async (membershipId: string) => {
  const rows = await prisma.employeeCustomFieldValue.findMany({
    where: { membershipId },
    include: { definition: true },
  });
  return Object.fromEntries(rows.map((row) => [row.definition.fieldKey, row.value]));
};
