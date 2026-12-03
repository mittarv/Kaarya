import type { ExitFieldAppliesTo, ExitFieldType, ExitFieldVisibility } from "./exit.types.js";

const VALID_FIELD_TYPES = new Set<ExitFieldType>([
  "text",
  "textarea",
  "date",
  "dropdown",
  "file",
  "checkbox",
  "number",
]);

const VALID_APPLIES_TO = new Set<ExitFieldAppliesTo>(["voluntary", "offboarding", "both"]);
const VALID_VISIBILITY = new Set<ExitFieldVisibility>(["employee", "operations", "both"]);

export const parseCreateFieldDefinition = (raw: unknown) => {
  if (!raw || typeof raw !== "object") {
    return { ok: false as const, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;

  const keyRaw = typeof payload.key === "string" ? payload.key.trim().toLowerCase() : "";
  const key = keyRaw.replaceAll(/[^a-z0-9_]/g, "_");
  if (!/^[a-z0-9_]{2,50}$/.test(key)) {
    return {
      ok: false as const,
      message: "Field key must be 2-50 characters consisting of letters, numbers, and underscores.",
    };
  }

  const label = typeof payload.label === "string" ? payload.label.trim() : "";
  if (label.length < 2 || label.length > 100) {
    return { ok: false as const, message: "Field label must be between 2 and 100 characters." };
  }

  const fieldType = (
    typeof payload.fieldType === "string" ? payload.fieldType.trim() : ""
  ) as ExitFieldType;
  if (!VALID_FIELD_TYPES.has(fieldType)) {
    return {
      ok: false as const,
      message: "Field type must be text, textarea, date, dropdown, file, checkbox, or number.",
    };
  }

  const appliesTo = (
    typeof payload.appliesTo === "string" ? payload.appliesTo.trim() : "both"
  ) as ExitFieldAppliesTo;
  if (!VALID_APPLIES_TO.has(appliesTo)) {
    return { ok: false as const, message: "Applies to must be voluntary, offboarding, or both." };
  }

  const visibility = (
    typeof payload.visibility === "string" ? payload.visibility.trim() : "operations"
  ) as ExitFieldVisibility;
  if (!VALID_VISIBILITY.has(visibility)) {
    return { ok: false as const, message: "Visibility must be employee, operations, or both." };
  }

  const required = Boolean(payload.required);

  let options: string[] | null = null;
  if (fieldType === "dropdown") {
    if (!Array.isArray(payload.options) || payload.options.length === 0) {
      return {
        ok: false as const,
        message: "Dropdown fields require a non-empty list of options.",
      };
    }
    options = payload.options.map((opt) => String(opt).trim()).filter(Boolean);
    if (options.length === 0) {
      return { ok: false as const, message: "Dropdown options cannot be blank." };
    }
  }

  return {
    ok: true as const,
    data: {
      key,
      label,
      fieldType,
      appliesTo,
      required,
      options,
      visibility,
    },
  };
};

export const parseUpdateFieldDefinition = (raw: unknown) => {
  if (!raw || typeof raw !== "object") {
    return { ok: false as const, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;

  const label = typeof payload.label === "string" ? payload.label.trim() : undefined;
  if (label !== undefined && (label.length < 2 || label.length > 100)) {
    return { ok: false as const, message: "Field label must be between 2 and 100 characters." };
  }

  const appliesTo =
    typeof payload.appliesTo === "string" &&
    VALID_APPLIES_TO.has(payload.appliesTo as ExitFieldAppliesTo)
      ? (payload.appliesTo as ExitFieldAppliesTo)
      : undefined;

  const visibility =
    typeof payload.visibility === "string" &&
    VALID_VISIBILITY.has(payload.visibility as ExitFieldVisibility)
      ? (payload.visibility as ExitFieldVisibility)
      : undefined;

  const required = payload.required !== undefined ? Boolean(payload.required) : undefined;

  let options: string[] | undefined = undefined;
  if (Array.isArray(payload.options)) {
    options = payload.options.map((opt) => String(opt).trim()).filter(Boolean);
  }

  return {
    ok: true as const,
    data: {
      label,
      appliesTo,
      visibility,
      required,
      options,
    },
  };
};

export const parseCreateVoluntaryCase = (raw: unknown) => {
  if (!raw || typeof raw !== "object") {
    return { ok: false as const, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;

  const noticeStartsOn =
    typeof payload.noticeStartsOn === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(payload.noticeStartsOn.trim())
      ? payload.noticeStartsOn.trim()
      : null;

  if (!noticeStartsOn) {
    return {
      ok: false as const,
      message: "Notice start date (YYYY-MM-DD) is required.",
    };
  }

  const values =
    payload.values && typeof payload.values === "object" && !Array.isArray(payload.values)
      ? (payload.values as Record<string, unknown>)
      : {};

  return {
    ok: true as const,
    data: {
      noticeStartsOn,
      values,
    },
  };
};

export const parseCreateOffboardingCase = (raw: unknown) => {
  if (!raw || typeof raw !== "object") {
    return { ok: false as const, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;

  const membershipId = typeof payload.membershipId === "string" ? payload.membershipId.trim() : "";
  if (!membershipId) {
    return { ok: false as const, message: "Select an employee to offboard." };
  }

  const lastWorkingDay =
    typeof payload.lastWorkingDay === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(payload.lastWorkingDay.trim())
      ? payload.lastWorkingDay.trim()
      : null;

  if (!lastWorkingDay) {
    return { ok: false as const, message: "Last working day (YYYY-MM-DD) is required." };
  }

  const noticeApplicable = payload.noticeApplicable !== false;

  const values =
    payload.values && typeof payload.values === "object" && !Array.isArray(payload.values)
      ? (payload.values as Record<string, unknown>)
      : {};

  return {
    ok: true as const,
    data: {
      membershipId,
      lastWorkingDay,
      noticeApplicable,
      values,
    },
  };
};

export const parseBypassOffboarding = (raw: unknown) => {
  const reason =
    raw && typeof raw === "object" && "reason" in raw && typeof raw.reason === "string"
      ? raw.reason.trim()
      : "";
  if (!reason || reason.length > 500) {
    return { ok: false as const, message: "Enter a bypass reason of 1 to 500 characters." };
  }
  return { ok: true as const, data: { reason } };
};

const exitStages = [
  "draft",
  "acknowledged",
  "notice",
  "clearance",
  "settlement",
  "closed",
] as const;

export const parseReturnStage = (raw: unknown) => {
  const payload = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const from = exitStages.find((stage) => stage === payload.from);
  const to = exitStages.find((stage) => stage === payload.to);
  const note = typeof payload.note === "string" ? payload.note.trim() : "";
  if (!from || !to || note.length > 500) {
    return {
      ok: false as const,
      message: "Select a valid stage and limit the note to 500 characters.",
    };
  }
  return { ok: true as const, data: { from, to, note } };
};

export const parseAdvanceStage = (raw: unknown) => {
  if (!raw || typeof raw !== "object") {
    return { ok: false as const, message: "Invalid payload." };
  }

  const payload = raw as Record<string, unknown>;
  const targetStatus =
    typeof payload.targetStatus === "string" ? payload.targetStatus.trim().toLowerCase() : "";

  const validStatuses = new Set(["acknowledged", "notice", "clearance", "settlement", "closed"]);
  if (!validStatuses.has(targetStatus)) {
    return { ok: false as const, message: "Invalid target stage." };
  }

  const note = typeof payload.note === "string" ? payload.note.trim() : undefined;

  return {
    ok: true as const,
    data: {
      targetStatus: targetStatus as
        "acknowledged" | "notice" | "clearance" | "settlement" | "closed",
      note,
    },
  };
};
