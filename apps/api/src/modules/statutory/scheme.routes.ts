import { Router } from "express";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import {
  evaluateScheme,
  pickVersionForDate,
  type CalculationConfig,
  type EligibilityRule,
} from "./statutory-calc.js";
import { LEGAL_ENTITY_MESSAGES, nameKeyFor, SCHEME_MESSAGES } from "./statutory.constants.js";
import {
  openAssignmentWhere,
  parseStatusFilter,
  toDateOnly,
  versionsOverlap,
} from "./statutory.shared.js";
import {
  createSchemeSchema,
  createVersionSchema,
  evaluatePayrollSchema,
  patchSchemeSchema,
  toDateOnly as toDate,
} from "./statutory.validation.js";
import { schemeSnapshot, serializeScheme, serializeSchemeVersion } from "./serialize-statutory.js";

const schemeRouter = Router();

const schemeInclude = {
  legalEntity: { select: { id: true, name: true, country: true } },
  versions: { orderBy: { effectiveFrom: "desc" as const } },
  filings: {
    where: { status: "active" },
    select: { id: true, frequency: true, dueDay: true, status: true },
  },
} as const;

const listRead = [
  requireAuth,
  requireAnyPermission(
    "statutory_scheme.manage",
    "statutory_rate.manage",
    "filing_requirement.manage",
    "filing_status.track",
    "legal_entity.manage",
  ),
] as const;

const schemeWrite = [requireAuth, requirePermission("statutory_scheme.manage")] as const;
const rateWrite = [requireAuth, requirePermission("statutory_rate.manage")] as const;

const loadScheme = (organizationId: string, id: string) =>
  prisma.statutoryScheme.findFirst({
    where: { id, organizationId },
    include: schemeInclude,
  });

schemeRouter.get("/", ...listRead, async (req: AuthedRequest, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const status = parseStatusFilter(req.query.status);
  const legalEntityId =
    typeof req.query.legalEntityId === "string" ? req.query.legalEntityId.trim() : "";
  const rows = await prisma.statutoryScheme.findMany({
    where: {
      organizationId: req.organizationId,
      ...(status === "all" ? {} : { status }),
      ...(legalEntityId ? { legalEntityId } : {}),
      ...(search
        ? {
            OR: [
              { name: { contains: search } },
              { schemeType: { contains: search } },
              { legalEntity: { name: { contains: search } } },
            ],
          }
        : {}),
    },
    include: schemeInclude,
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map(serializeScheme) });
});

/** Payroll-agnostic evaluation — registered before /:id so the path is not captured. */
schemeRouter.post("/evaluate-for-payroll", ...listRead, async (req: AuthedRequest, res) => {
  const parsed = evaluatePayrollSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid evaluation request.",
    });
    return;
  }

  const membership = await prisma.membership.findFirst({
    where: { id: parsed.data.membershipId, organizationId: req.organizationId },
    select: { id: true },
  });
  if (!membership) {
    res.status(404).json({ success: false, message: "Person not found." });
    return;
  }

  const asOf = toDateOnly(parsed.data.asOf);
  const assignment = await prisma.membershipLegalEntityAssignment.findFirst({
    where: {
      organizationId: req.organizationId,
      membershipId: membership.id,
      ...openAssignmentWhere(asOf),
    },
    include: { legalEntity: true },
    orderBy: { effectiveFrom: "desc" },
  });

  if (!assignment || assignment.legalEntity.status !== "active") {
    res.json({
      success: true,
      data: {
        membershipId: membership.id,
        asOf: parsed.data.asOf,
        legalEntity: null,
        schemes: [],
        message: "No active legal entity assignment for this date.",
      },
    });
    return;
  }

  const schemes = await prisma.statutoryScheme.findMany({
    where: {
      organizationId: req.organizationId,
      legalEntityId: assignment.legalEntityId,
      status: "active",
    },
    include: { versions: true },
  });

  const results = schemes.map((scheme) => {
    const version = pickVersionForDate(scheme.versions, asOf);
    if (!version) {
      return {
        schemeId: scheme.id,
        schemeName: scheme.name,
        schemeType: scheme.schemeType,
        versionId: null,
        versionLabel: null,
        eligible: false,
        employeeAmount: 0,
        employerAmount: 0,
        appliedBase: 0,
        reason: SCHEME_MESSAGES.versionRequired,
      };
    }
    const evalResult = evaluateScheme({
      schemeType: scheme.schemeType,
      calculationConfig: (version.calculationConfig ?? {}) as CalculationConfig,
      eligibilityRule: (scheme.eligibilityRule ?? null) as EligibilityRule | null,
      wageBase: parsed.data.wageBase,
      employmentType: parsed.data.employmentType,
    });
    return {
      schemeId: scheme.id,
      schemeName: scheme.name,
      schemeType: scheme.schemeType,
      versionId: version.id,
      versionLabel: version.versionLabel,
      ...evalResult,
    };
  });

  res.json({
    success: true,
    data: {
      membershipId: membership.id,
      asOf: parsed.data.asOf,
      legalEntity: {
        id: assignment.legalEntity.id,
        name: assignment.legalEntity.name,
        country: assignment.legalEntity.country,
        currency: assignment.legalEntity.currency,
      },
      schemes: results,
    },
  });
});

schemeRouter.get("/:id", ...listRead, async (req: AuthedRequest, res) => {
  const row = await loadScheme(req.organizationId!, String(req.params.id));
  if (!row) {
    res.status(404).json({ success: false, message: SCHEME_MESSAGES.notFound });
    return;
  }
  res.json({ success: true, data: serializeScheme(row) });
});

schemeRouter.post("/", ...schemeWrite, async (req: AuthedRequest, res) => {
  const parsed = createSchemeSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid scheme.",
    });
    return;
  }

  const entity = await prisma.legalEntity.findFirst({
    where: {
      id: parsed.data.legalEntityId,
      organizationId: req.organizationId,
      status: "active",
    },
  });
  if (!entity) {
    res.status(400).json({ success: false, message: LEGAL_ENTITY_MESSAGES.notFound });
    return;
  }

  const nameKey = nameKeyFor(parsed.data.name);
  const taken = await prisma.statutoryScheme.findFirst({
    where: { legalEntityId: entity.id, nameKey },
    select: { id: true },
  });
  if (taken) {
    res.status(409).json({ success: false, message: SCHEME_MESSAGES.nameTaken });
    return;
  }

  if (parsed.data.version) {
    const from = toDate(parsed.data.version.effectiveFrom);
    const to = parsed.data.version.effectiveTo ? toDate(parsed.data.version.effectiveTo) : null;
    if (to && to < from) {
      res.status(400).json({
        success: false,
        message: "Version effectiveTo must be on or after effectiveFrom.",
      });
      return;
    }
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.statutoryScheme.create({
        data: {
          organizationId: req.organizationId!,
          legalEntityId: entity.id,
          name: parsed.data.name.trim(),
          nameKey,
          schemeType: parsed.data.schemeType,
          calculationRule: parsed.data.calculationRule ?? Prisma.JsonNull,
          eligibilityRule: parsed.data.eligibilityRule ?? Prisma.JsonNull,
          status: parsed.data.status,
          ...(parsed.data.version
            ? {
                versions: {
                  create: {
                    organizationId: req.organizationId!,
                    versionLabel: parsed.data.version.versionLabel,
                    effectiveFrom: toDate(parsed.data.version.effectiveFrom),
                    effectiveTo: parsed.data.version.effectiveTo
                      ? toDate(parsed.data.version.effectiveTo)
                      : null,
                    calculationConfig: parsed.data.version.calculationConfig,
                  },
                },
              }
            : {}),
        },
        include: schemeInclude,
      });
      const serialized = serializeScheme(row);
      await writeAuditLog(tx, {
        ...actor,
        action: "STATUTORY_SCHEME_CREATED",
        entityType: "statutory_scheme",
        entityId: row.id,
        module: "payroll",
        feature: "statutory_compliance",
        ...snapshotDiff({}, schemeSnapshot(serialized)),
      });
      return serialized;
    });
    res.status(201).json({
      success: true,
      message: "Statutory scheme created successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ success: false, message: SCHEME_MESSAGES.nameTaken });
      return;
    }
    throw error;
  }
});

schemeRouter.patch("/:id", ...schemeWrite, async (req: AuthedRequest, res) => {
  const existing = await loadScheme(req.organizationId!, String(req.params.id));
  if (!existing) {
    res.status(404).json({ success: false, message: SCHEME_MESSAGES.notFound });
    return;
  }

  const parsed = patchSchemeSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid scheme.",
    });
    return;
  }

  const nextName = parsed.data.name?.trim() ?? existing.name;
  const nextNameKey = nameKeyFor(nextName);
  if (nextNameKey !== existing.nameKey) {
    const taken = await prisma.statutoryScheme.findFirst({
      where: {
        legalEntityId: existing.legalEntityId,
        nameKey: nextNameKey,
        id: { not: existing.id },
      },
      select: { id: true },
    });
    if (taken) {
      res.status(409).json({ success: false, message: SCHEME_MESSAGES.nameTaken });
      return;
    }
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };
  const before = schemeSnapshot(serializeScheme(existing));

  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.statutoryScheme.update({
      where: { id: existing.id },
      data: {
        name: nextName,
        nameKey: nextNameKey,
        schemeType: parsed.data.schemeType ?? existing.schemeType,
        ...(parsed.data.calculationRule !== undefined
          ? { calculationRule: parsed.data.calculationRule ?? Prisma.JsonNull }
          : {}),
        ...(parsed.data.eligibilityRule !== undefined
          ? { eligibilityRule: parsed.data.eligibilityRule ?? Prisma.JsonNull }
          : {}),
        status: parsed.data.status ?? existing.status,
      },
      include: schemeInclude,
    });
    const serialized = serializeScheme(row);
    await writeAuditLog(tx, {
      ...actor,
      action: "STATUTORY_SCHEME_UPDATED",
      entityType: "statutory_scheme",
      entityId: row.id,
      module: "payroll",
      feature: "statutory_compliance",
      ...snapshotDiff(before, schemeSnapshot(serialized)),
    });
    return serialized;
  });

  res.json({ success: true, message: "Statutory scheme updated.", data: saved });
});

schemeRouter.post("/:id/versions", ...rateWrite, async (req: AuthedRequest, res) => {
  const existing = await loadScheme(req.organizationId!, String(req.params.id));
  if (!existing) {
    res.status(404).json({ success: false, message: SCHEME_MESSAGES.notFound });
    return;
  }

  const parsed = createVersionSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid scheme version.",
    });
    return;
  }

  const effectiveFrom = toDate(parsed.data.effectiveFrom);
  const effectiveTo = parsed.data.effectiveTo ? toDate(parsed.data.effectiveTo) : null;
  if (effectiveTo && effectiveTo < effectiveFrom) {
    res.status(400).json({
      success: false,
      message: "Version effectiveTo must be on or after effectiveFrom.",
    });
    return;
  }

  const labelTaken = existing.versions.some(
    (row) => row.versionLabel.toLowerCase() === parsed.data.versionLabel.trim().toLowerCase(),
  );
  if (labelTaken) {
    res.status(409).json({ success: false, message: SCHEME_MESSAGES.versionExists });
    return;
  }

  // Close any open-ended version that ends the day before the new one starts.
  const openVersions = existing.versions.filter((row) => row.effectiveTo === null);
  for (const open of openVersions) {
    if (open.effectiveFrom.getTime() >= effectiveFrom.getTime()) {
      res.status(409).json({ success: false, message: SCHEME_MESSAGES.versionOverlap });
      return;
    }
  }

  const overlap = existing.versions
    .filter((row) => row.effectiveTo !== null)
    .some((row) => versionsOverlap(row, effectiveFrom, effectiveTo));
  if (overlap) {
    res.status(409).json({ success: false, message: SCHEME_MESSAGES.versionOverlap });
    return;
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  try {
    const saved = await prisma.$transaction(async (tx) => {
      for (const open of openVersions) {
        const closeTo = new Date(effectiveFrom);
        closeTo.setUTCDate(closeTo.getUTCDate() - 1);
        if (closeTo.getTime() >= open.effectiveFrom.getTime()) {
          await tx.statutorySchemeVersion.update({
            where: { id: open.id },
            data: { effectiveTo: closeTo },
          });
        }
      }
      const row = await tx.statutorySchemeVersion.create({
        data: {
          organizationId: req.organizationId!,
          schemeId: existing.id,
          versionLabel: parsed.data.versionLabel.trim(),
          effectiveFrom,
          effectiveTo,
          calculationConfig: parsed.data.calculationConfig,
        },
      });
      // Keep scheme.calculationRule as the latest-rate default for UI / defaults.
      await tx.statutoryScheme.update({
        where: { id: existing.id },
        data: { calculationRule: parsed.data.calculationConfig },
      });
      await writeAuditLog(tx, {
        ...actor,
        action: "STATUTORY_SCHEME_VERSION_CREATED",
        entityType: "statutory_scheme_version",
        entityId: row.id,
        module: "payroll",
        feature: "statutory_compliance",
        changedFields: ["versionLabel", "effectiveFrom", "effectiveTo", "calculationConfig"],
        previousValues: {},
        updatedValues: {
          versionLabel: row.versionLabel,
          effectiveFrom: parsed.data.effectiveFrom,
          effectiveTo: parsed.data.effectiveTo ?? null,
          calculationConfig: parsed.data.calculationConfig,
          schemeId: existing.id,
        },
      });
      return serializeSchemeVersion(row);
    });
    res.status(201).json({
      success: true,
      message: "Scheme version created.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ success: false, message: SCHEME_MESSAGES.versionExists });
      return;
    }
    throw error;
  }
});

export default schemeRouter;
