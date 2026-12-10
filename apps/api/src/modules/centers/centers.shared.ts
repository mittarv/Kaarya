import { normalizeLabel, normalizeNameKey } from "../../lib/names.js";
import { prisma } from "../../lib/prisma.js";

export const normalizeCodeKey = (value: string) => normalizeNameKey(value);

export const parseStatusFilter = (raw: unknown): "active" | "inactive" | "all" => {
  if (typeof raw !== "string") {
    return "all";
  }
  const value = raw.trim().toLowerCase();
  if (value === "active" || value === "inactive" || value === "all") {
    return value;
  }
  return "all";
};

export const toDateOnly = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

export const isValidIsoDateString = (isoDate: string): boolean => {
  if (typeof isoDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    return false;
  }
  const date = toDateOnly(isoDate);
  if (Number.isNaN(date.getTime())) {
    return false;
  }
  return date.toISOString().slice(0, 10) === isoDate;
};

export const isoDateFromDb = (value: Date | null | undefined) =>
  value ? value.toISOString().slice(0, 10) : null;

export const todayIsoDate = () => new Date().toISOString().slice(0, 10);

export const subtractOneDay = (isoDate: string) => {
  const date = toDateOnly(isoDate);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

/**
 * Decide how to end an open-ended assignment when starting a new one (or clearing).
 * Same-day changes replace the row so we never write effectiveTo < effectiveFrom.
 */
export const planCloseOpenAssignment = (
  openEffectiveFrom: Date,
  newEffectiveFromIso: string,
):
  | { action: "replace" }
  | { action: "close"; effectiveTo: Date }
  | { action: "reject"; message: string } => {
  const openFromIso = isoDateFromDb(openEffectiveFrom);
  if (!openFromIso) {
    return { action: "replace" };
  }
  if (newEffectiveFromIso < openFromIso) {
    return {
      action: "reject",
      message: "Effective from cannot be before the current assignment start date.",
    };
  }
  if (newEffectiveFromIso === openFromIso) {
    return { action: "replace" };
  }
  return { action: "close", effectiveTo: toDateOnly(subtractOneDay(newEffectiveFromIso)) };
};

export const parseAsOfDate = (raw: unknown) => {
  if (typeof raw !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return todayIsoDate();
  }
  return raw.trim();
};

export const resolveOwnerMembership = async (
  organizationId: string,
  ownerMembershipId: string | null,
  currentOwnerId?: string | null,
) => {
  if (!ownerMembershipId) {
    return { ok: true as const, id: null };
  }
  const keepCurrent = Boolean(currentOwnerId && currentOwnerId === ownerMembershipId);
  const membership = await prisma.membership.findFirst({
    where: {
      id: ownerMembershipId,
      organizationId,
      ...(keepCurrent ? {} : { employmentStatus: { not: "exited" as const } }),
    },
    select: { id: true },
  });
  if (!membership) {
    return { ok: false as const };
  }
  return { ok: true as const, id: membership.id };
};

export const normalizeCenterLabel = (value: string) => normalizeLabel(value);

export const assignmentActiveOn = (asOf: Date, effectiveFrom: Date, effectiveTo: Date | null) =>
  effectiveFrom <= asOf && (effectiveTo === null || effectiveTo >= asOf);

export const openAssignmentWhere = (asOf: Date) => ({
  effectiveFrom: { lte: asOf },
  OR: [{ effectiveTo: null }, { effectiveTo: { gte: asOf } }],
});

export const countOpenCostCenterAssignments = (organizationId: string, costCenterId: string) =>
  prisma.membershipCostCenterAssignment.count({
    where: {
      organizationId,
      costCenterId,
      effectiveTo: null,
    },
  });

export const countOpenRevenueCenterAssignments = (
  organizationId: string,
  revenueCenterId: string,
) =>
  prisma.membershipRevenueCenterAssignment.count({
    where: {
      organizationId,
      revenueCenterId,
      effectiveTo: null,
    },
  });
