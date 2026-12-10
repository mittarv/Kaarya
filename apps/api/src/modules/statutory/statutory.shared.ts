import { prisma } from "../../lib/prisma.js";
import { openAssignmentWhere, toDateOnly, todayIsoDate } from "../centers/centers.shared.js";

export {
  toDateOnly,
  todayIsoDate,
  openAssignmentWhere,
  planCloseOpenAssignment,
} from "../centers/centers.shared.js";

export const parseStatusFilter = (raw: unknown): "active" | "inactive" | "all" => {
  if (typeof raw !== "string") return "all";
  const value = raw.trim().toLowerCase();
  if (value === "active" || value === "inactive" || value === "all") return value;
  return "all";
};

export const countOpenLegalEntityAssignments = (organizationId: string, legalEntityId: string) =>
  prisma.membershipLegalEntityAssignment.count({
    where: { organizationId, legalEntityId, effectiveTo: null },
  });

export const countActiveSchemes = (organizationId: string, legalEntityId: string) =>
  prisma.statutoryScheme.count({
    where: { organizationId, legalEntityId, status: "active" },
  });

export const loadCurrentLegalEntity = async (organizationId: string, membershipId: string) => {
  const asOf = toDateOnly(todayIsoDate());
  const open = await prisma.membershipLegalEntityAssignment.findFirst({
    where: { organizationId, membershipId, ...openAssignmentWhere(asOf) },
    include: {
      legalEntity: {
        select: { id: true, name: true, country: true, currency: true, status: true },
      },
    },
    orderBy: { effectiveFrom: "desc" },
  });
  if (!open) return null;
  return {
    id: open.id,
    membershipId: open.membershipId,
    legalEntityId: open.legalEntityId,
    effectiveFrom: open.effectiveFrom.toISOString().slice(0, 10),
    effectiveTo: open.effectiveTo ? open.effectiveTo.toISOString().slice(0, 10) : null,
    legalEntity: open.legalEntity,
  };
};

/** True when [from, to] overlaps an existing version window (inclusive dates). */
export const versionsOverlap = (
  existing: { effectiveFrom: Date; effectiveTo: Date | null },
  nextFrom: Date,
  nextTo: Date | null,
) => {
  const aFrom = existing.effectiveFrom.getTime();
  const aTo = existing.effectiveTo ? existing.effectiveTo.getTime() : Number.POSITIVE_INFINITY;
  const bFrom = nextFrom.getTime();
  const bTo = nextTo ? nextTo.getTime() : Number.POSITIVE_INFINITY;
  return aFrom <= bTo && bFrom <= aTo;
};
