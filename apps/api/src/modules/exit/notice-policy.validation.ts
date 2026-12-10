import type { NoticePolicyRule } from "./notice-policy.types.js";

export type UpdateNoticePolicyParsed = {
  ok: true;
  data: {
    defaultNoticeDays: number;
    rules: NoticePolicyRule[];
    status?: string;
  };
};

export type UpdateNoticePolicyError = {
  ok: false;
  message: string;
};

export const parseUpdateNoticePolicy = (
  raw: unknown,
): UpdateNoticePolicyParsed | UpdateNoticePolicyError => {
  if (!raw || typeof raw !== "object") {
    return { ok: false, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;

  const defaultNoticeDays = Number(payload.defaultNoticeDays);
  if (!Number.isInteger(defaultNoticeDays) || defaultNoticeDays < 0 || defaultNoticeDays > 365) {
    return {
      ok: false,
      message: "Default notice days must be an integer between 0 and 365.",
    };
  }

  const rules: NoticePolicyRule[] = [];
  if (payload.rules !== undefined && payload.rules !== null) {
    if (!Array.isArray(payload.rules)) {
      return { ok: false, message: "Rules must be an array." };
    }

    const seenTypes = new Set<string>();
    for (const rule of payload.rules) {
      if (!rule || typeof rule !== "object") {
        return { ok: false, message: "Each rule must be an object." };
      }
      const item = rule as Record<string, unknown>;
      const employeeTypeId =
        typeof item.employeeTypeId === "string" ? item.employeeTypeId.trim() : "";
      if (!employeeTypeId) {
        return { ok: false, message: "Each rule must have an employeeTypeId." };
      }
      if (seenTypes.has(employeeTypeId)) {
        return { ok: false, message: "Duplicate rule for employee type." };
      }
      seenTypes.add(employeeTypeId);

      const noticeDays = Number(item.noticeDays);
      if (!Number.isInteger(noticeDays) || noticeDays < 0 || noticeDays > 365) {
        return {
          ok: false,
          message: "Rule notice days must be an integer between 0 and 365.",
        };
      }

      rules.push({
        employeeTypeId,
        employeeTypeName:
          typeof item.employeeTypeName === "string" ? item.employeeTypeName.trim() : undefined,
        noticeDays,
      });
    }
  }

  const status = typeof payload.status === "string" ? payload.status.trim() : undefined;

  return {
    ok: true,
    data: {
      defaultNoticeDays,
      rules,
      status,
    },
  };
};
