import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { getBlobStorage } from "../../lib/storage/create-blob-storage.js";
import {
  companyPolicyObjectKey,
  handbookPolicyObjectKey,
} from "../../lib/storage/document-keys.js";
import { POLICY_INHERITANCE } from "../knowledge/policy-inheritance.js";
import { applicableMembershipFilter } from "../knowledge/applicability.js";

export type AttachedHandbookPolicyDto = {
  id: string;
  title: string;
  category: string;
  status: string;
  companyPolicyId: string | null;
};

type AttachRow = {
  companyPolicyId: string | null;
  template: {
    id: string;
    title: string;
    category: string;
    status: string;
  };
};

export const serializeAttachedHandbookPolicy = (row: AttachRow): AttachedHandbookPolicyDto => ({
  id: row.template.id,
  title: row.template.title,
  category: row.template.category,
  status: row.template.status,
  companyPolicyId: row.companyPolicyId,
});

export const handbookPolicyAttachmentInclude = {
  handbookPolicies: {
    include: {
      template: {
        select: { id: true, title: true, category: true, status: true },
      },
    },
    orderBy: { createdAt: "asc" as const },
  },
} as const;

export const normalizeHandbookPolicyIds = (ids: string[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
};

export const validateHandbookPolicyAttachIds = (
  requestedIds: string[],
  found: Array<{ id: string; status: string; deletedAt: Date | null }>,
  currentlyAttachedIds: string[],
): { ok: true } | { ok: false; message: string } => {
  const uniqueIds = normalizeHandbookPolicyIds(requestedIds);
  const foundById = new Map(found.map((row) => [row.id, row]));
  const attached = new Set(currentlyAttachedIds);

  for (const id of uniqueIds) {
    const row = foundById.get(id);
    if (!row || row.deletedAt) {
      return {
        ok: false,
        message: "One or more organization policies are missing.",
      };
    }
    if (row.status !== "active" && !attached.has(id)) {
      return {
        ok: false,
        message: "One or more organization policies are inactive.",
      };
    }
  }
  return { ok: true };
};

type TemplateVersionFile = {
  id: string;
  versionLabel: string;
  effectiveOn: Date | null;
  status: string;
  requiresAcknowledgement: boolean;
  body: string | null;
  externalUrl: string | null;
  fileName: string | null;
  mimeType: string | null;
  fileSize: number | null;
  storageKey: string | null;
  publishedAt: Date | null;
};

type TemplateWithVersion = {
  id: string;
  title: string;
  titleKey: string;
  category: string;
  status: string;
  currentVersionId: string | null;
  versions: TemplateVersionFile[];
};

const copyTemplateFileToEntity = async (
  templateId: string,
  organizationId: string,
  policyId: string,
  version: Pick<TemplateVersionFile, "storageKey" | "fileName" | "mimeType" | "fileSize">,
) => {
  if (!version.storageKey) return null;
  const objectKey = handbookPolicyObjectKey(templateId, version.storageKey);
  try {
    const buffer = await getBlobStorage().getObject(objectKey);
    await getBlobStorage().putObject(
      companyPolicyObjectKey(organizationId, policyId, version.storageKey),
      buffer,
      version.mimeType || "application/octet-stream",
    );
  } catch (error) {
    // Dev/stage DBs can reference handbook blobs that were never uploaded (or were deleted).
    // Still materialize the policy metadata so entity create is not blocked.
    console.warn(
      `[handbook] skipped file copy for template ${templateId} (${objectKey}):`,
      error instanceof Error ? error.message : error,
    );
    return null;
  }
  return {
    storageKey: version.storageKey,
    fileName: version.fileName,
    mimeType: version.mimeType,
    fileSize: version.fileSize,
  };
};

const loadTemplateWithVersions = async (
  tx: Prisma.TransactionClient,
  templateId: string,
): Promise<TemplateWithVersion | null> =>
  tx.handbookPolicyTemplate.findFirst({
    where: { id: templateId, deletedAt: null },
    include: { versions: { orderBy: { createdAt: "desc" } } },
  });

const materializeTemplate = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  template: TemplateWithVersion,
): Promise<string> => {
  const current =
    template.versions.find((version) => version.id === template.currentVersionId) ??
    template.versions.find((version) => version.status === "published") ??
    template.versions[0];

  if (!current || current.status !== "published") {
    throw Object.assign(
      new Error(`Organization policy "${template.title}" has no published version.`),
      { status: 400, code: "handbook_not_published" },
    );
  }

  // Re-attach path: a live override/local copy from this template must be relinked,
  // never duplicated (MySQL cannot partial-unique on deletedAt).
  const existingFromTemplate = await tx.companyPolicy.findFirst({
    where: {
      organizationId,
      sourceTemplateId: template.id,
      deletedAt: null,
    },
    select: { id: true },
  });
  if (existingFromTemplate) {
    return existingFromTemplate.id;
  }

  let titleKey = template.titleKey;
  const clash = await tx.companyPolicy.findFirst({
    where: { organizationId, titleKey, deletedAt: null },
    select: { id: true, sourceTemplateId: true },
  });
  if (clash) {
    titleKey = `org:${template.id}:${titleKey}`.slice(0, 220);
  }

  const policy = await tx.companyPolicy.create({
    data: {
      organizationId,
      title: template.title,
      titleKey,
      category: template.category,
      status: "active",
      sourceTemplateId: template.id,
      inheritanceMode: POLICY_INHERITANCE.ORG_DEFAULT,
    },
  });

  const fileMeta = await copyTemplateFileToEntity(template.id, organizationId, policy.id, current);

  const version = await tx.companyPolicyVersion.create({
    data: {
      organizationId,
      policyId: policy.id,
      versionLabel: current.versionLabel,
      effectiveOn: current.effectiveOn,
      status: "published",
      requiresAcknowledgement: current.requiresAcknowledgement,
      body: current.body,
      externalUrl: current.externalUrl,
      publishedAt: current.publishedAt ?? new Date(),
      ...fileMeta,
    },
  });

  await tx.companyPolicy.update({
    where: { id: policy.id },
    data: { currentVersionId: version.id },
  });

  await tx.companyPolicyTarget.create({
    data: {
      policyId: policy.id,
      targetType: "organization",
      targetValue: organizationId,
    },
  });

  return policy.id;
};

const ensureAttached = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  template: TemplateWithVersion,
) => {
  const existing = await tx.organizationHandbookPolicy.findUnique({
    where: {
      organizationId_templateId: { organizationId, templateId: template.id },
    },
    select: {
      id: true,
      companyPolicyId: true,
      companyPolicy: { select: { id: true, deletedAt: true } },
    },
  });
  if (existing?.companyPolicyId && existing.companyPolicy && !existing.companyPolicy.deletedAt) {
    return existing.companyPolicyId;
  }

  const companyPolicyId = await materializeTemplate(tx, organizationId, template);
  if (existing) {
    await tx.organizationHandbookPolicy.update({
      where: { id: existing.id },
      data: { companyPolicyId },
    });
  } else {
    await tx.organizationHandbookPolicy.create({
      data: { organizationId, templateId: template.id, companyPolicyId },
    });
  }
  return companyPolicyId;
};

/**
 * Push a published Organization policy to every active entity.
 * Entity overrides are left alone; missing attachments are materialized as org_default.
 */
export const propagatePublishedTemplateToAllEntities = async (
  templateId: string,
): Promise<{ entities: number }> => {
  const template = await loadTemplateWithVersions(prisma, templateId);
  if (!template || template.status !== "active") {
    return { entities: 0 };
  }
  const current =
    template.versions.find((version) => version.id === template.currentVersionId) ??
    template.versions.find((version) => version.status === "published");
  if (!current || current.status !== "published") {
    return { entities: 0 };
  }

  const entities = await prisma.organization.findMany({
    where: { status: "ACTIVE" },
    select: { id: true },
  });

  let count = 0;
  for (const entity of entities) {
    await prisma.$transaction(async (tx) => {
      await ensureAttached(tx, entity.id, template);
    });
    count += 1;
  }
  return { entities: count };
};

/**
 * When Organization publishes a new version, refresh org_default copies only.
 * Entity-local and entity_override policies are never touched.
 */
export const pushPublishedVersionToOrgDefaults = async (
  templateId: string,
  versionId: string,
): Promise<{ updated: number }> => {
  const template = await loadTemplateWithVersions(prisma, templateId);
  if (!template) return { updated: 0 };
  const version = template.versions.find((row) => row.id === versionId);
  if (!version || version.status !== "published") return { updated: 0 };

  const attachments = await prisma.organizationHandbookPolicy.findMany({
    where: { templateId },
    include: {
      companyPolicy: {
        select: {
          id: true,
          organizationId: true,
          inheritanceMode: true,
          deletedAt: true,
          versions: { select: { versionLabel: true } },
        },
      },
    },
  });

  let updated = 0;
  for (const row of attachments) {
    const policy = row.companyPolicy;
    if (!policy || policy.deletedAt || policy.inheritanceMode !== POLICY_INHERITANCE.ORG_DEFAULT)
      continue;
    if (policy.versions.some((item) => item.versionLabel === version.versionLabel)) continue;

    const fileMeta = await copyTemplateFileToEntity(
      templateId,
      policy.organizationId,
      policy.id,
      version,
    );

    await prisma.$transaction(async (tx) => {
      await tx.companyPolicyVersion.updateMany({
        where: { policyId: policy.id, status: "published" },
        data: { status: "superseded" },
      });
      const created = await tx.companyPolicyVersion.create({
        data: {
          organizationId: policy.organizationId,
          policyId: policy.id,
          versionLabel: version.versionLabel,
          effectiveOn: version.effectiveOn,
          status: "published",
          requiresAcknowledgement: version.requiresAcknowledgement,
          body: version.body,
          externalUrl: version.externalUrl,
          publishedAt: version.publishedAt ?? new Date(),
          ...fileMeta,
        },
      });
      await tx.companyPolicy.update({
        where: { id: policy.id },
        data: {
          currentVersionId: created.id,
          title: template.title,
          category: template.category,
          status: "active",
        },
      });
    });
    updated += 1;
  }
  return { updated };
};

/**
 * Sync Organization title/category onto entity copies that are still org_default.
 * Entity overrides and entity-local policies are never touched.
 */
export const syncOrgDefaultMetadataFromTemplate = async (
  templateId: string,
): Promise<{ updated: number }> => {
  const template = await prisma.handbookPolicyTemplate.findFirst({
    where: { id: templateId, deletedAt: null },
    select: { id: true, title: true, category: true },
  });
  if (!template) return { updated: 0 };

  const result = await prisma.companyPolicy.updateMany({
    where: {
      sourceTemplateId: templateId,
      inheritanceMode: POLICY_INHERITANCE.ORG_DEFAULT,
      deletedAt: null,
    },
    data: {
      title: template.title,
      category: template.category,
      status: "active",
    },
  });
  return { updated: result.count };
};

/** Active published Organization policy ids — used when onboarding an entity. */
export const listActivePublishedHandbookTemplateIds = async (
  tx: Prisma.TransactionClient | typeof prisma = prisma,
): Promise<string[]> => {
  const rows = await tx.handbookPolicyTemplate.findMany({
    where: {
      deletedAt: null,
      status: "active",
      versions: { some: { status: "published" } },
    },
    select: { id: true },
    orderBy: { title: "asc" },
  });
  return rows.map((row) => row.id);
};

/**
 * Replace-set entity ↔ handbook template attachments and materialize org_default policies.
 * Detaching soft-deletes org_default materializations; entity_override copies are kept.
 */
export const syncOrganizationHandbookPolicies = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  handbookPolicyIds: string[],
): Promise<{ ok: true } | { ok: false; message: string }> => {
  const uniqueIds = normalizeHandbookPolicyIds(handbookPolicyIds);

  const currentlyAttached = await tx.organizationHandbookPolicy.findMany({
    where: { organizationId },
    select: {
      id: true,
      templateId: true,
      companyPolicyId: true,
      companyPolicy: { select: { id: true, inheritanceMode: true, titleKey: true } },
    },
  });
  const currentlyAttachedIds = currentlyAttached.map((row) => row.templateId);

  let templates: TemplateWithVersion[] = [];
  if (uniqueIds.length > 0) {
    const found = await tx.handbookPolicyTemplate.findMany({
      where: { id: { in: uniqueIds } },
      include: { versions: { orderBy: { createdAt: "desc" } } },
    });
    const validated = validateHandbookPolicyAttachIds(uniqueIds, found, currentlyAttachedIds);
    if (!validated.ok) return validated;
    templates = found;
  }

  const keep = new Set(uniqueIds);
  for (const row of currentlyAttached) {
    if (keep.has(row.templateId)) continue;
    if (
      row.companyPolicyId &&
      row.companyPolicy?.inheritanceMode === POLICY_INHERITANCE.ORG_DEFAULT
    ) {
      await tx.companyPolicy.update({
        where: { id: row.companyPolicyId },
        data: {
          deletedAt: new Date(),
          titleKey: `deleted:${row.companyPolicyId}`,
          status: "archived",
        },
      });
    }
    await tx.organizationHandbookPolicy.delete({ where: { id: row.id } });
  }

  const byTemplateId = new Map(templates.map((row) => [row.id, row]));
  const existingByTemplate = new Map(currentlyAttached.map((row) => [row.templateId, row]));

  for (const templateId of uniqueIds) {
    const existing = existingByTemplate.get(templateId);
    if (existing) continue;
    const template = byTemplateId.get(templateId);
    if (!template) continue;
    const companyPolicyId = await materializeTemplate(tx, organizationId, template);
    await tx.organizationHandbookPolicy.create({
      data: { organizationId, templateId, companyPolicyId },
    });
  }

  // Attaching Organization handbook policies requires the Policies product surface,
  // unless explicitly disabled by a superadmin.
  if (uniqueIds.length > 0) {
    const existingKnowledge = await tx.organizationModule.findUnique({
      where: {
        organizationId_moduleId: { organizationId, moduleId: "knowledge" },
      },
      select: { enabled: true },
    });
    if (!existingKnowledge || existingKnowledge.enabled) {
      await tx.organizationModule.upsert({
        where: {
          organizationId_moduleId: { organizationId, moduleId: "knowledge" },
        },
        create: {
          organizationId,
          moduleId: "knowledge",
          enabled: true,
          employeeAccess: true,
        },
        update: { enabled: true },
      });
    }
  }

  return { ok: true };
};

/**
 * Detach a template from every entity and archive Organization-default copies.
 * Entity overrides and entity-local policies are left alone.
 */
export const detachTemplateFromAllEntities = async (
  templateId: string,
): Promise<{ detached: number }> => {
  const attachments = await prisma.organizationHandbookPolicy.findMany({
    where: { templateId },
    select: {
      id: true,
      companyPolicyId: true,
      companyPolicy: { select: { id: true, inheritanceMode: true } },
    },
  });

  await prisma.$transaction(async (tx) => {
    for (const row of attachments) {
      if (
        row.companyPolicyId &&
        row.companyPolicy?.inheritanceMode === POLICY_INHERITANCE.ORG_DEFAULT
      ) {
        await tx.companyPolicy.update({
          where: { id: row.companyPolicyId },
          data: {
            deletedAt: new Date(),
            titleKey: `deleted:${row.companyPolicyId}`,
            status: "archived",
          },
        });
      }
      await tx.organizationHandbookPolicy.delete({ where: { id: row.id } });
    }
  });

  return { detached: attachments.length };
};

/**
 * Hide Organization-default copies when a template is deactivated.
 * Entity overrides and entity-local policies are left alone.
 */
export const deactivateOrgDefaultCopies = async (
  templateId: string,
): Promise<{ updated: number }> => {
  const result = await prisma.companyPolicy.updateMany({
    where: {
      sourceTemplateId: templateId,
      inheritanceMode: POLICY_INHERITANCE.ORG_DEFAULT,
      deletedAt: null,
    },
    data: { status: "inactive" },
  });
  return { updated: result.count };
};

/**
 * Restore Organization-default copies when a template is reactivated.
 * Entity overrides and entity-local policies are left alone.
 */
export const activateOrgDefaultCopies = async (
  templateId: string,
): Promise<{ updated: number }> => {
  const result = await prisma.companyPolicy.updateMany({
    where: {
      sourceTemplateId: templateId,
      inheritanceMode: POLICY_INHERITANCE.ORG_DEFAULT,
      deletedAt: null,
    },
    data: { status: "active" },
  });
  return { updated: result.count };
};

export type TemplateAcknowledgementSummary = {
  required: boolean;
  totalEmployees: number;
  acknowledgedEmployees: number;
  pendingEmployees: number;
  percentage: number;
  assignedEntityCount: number;
};

/**
 * Aggregate employee acknowledgement statistics across all attached entities
 * for a list of Handbook Policy Templates.
 */
export const aggregateHandbookTemplateAcknowledgements = async (
  templateIds: string[],
): Promise<Map<string, TemplateAcknowledgementSummary>> => {
  const summaries = new Map<string, TemplateAcknowledgementSummary>();
  if (!templateIds.length) return summaries;

  for (const id of templateIds) {
    summaries.set(id, {
      required: false,
      totalEmployees: 0,
      acknowledgedEmployees: 0,
      pendingEmployees: 0,
      percentage: 0,
      assignedEntityCount: 0,
    });
  }

  // 1. Fetch template version details to determine requirements and target version labels
  const templates = await prisma.handbookPolicyTemplate.findMany({
    where: { id: { in: templateIds }, deletedAt: null },
    select: {
      id: true,
      currentVersionId: true,
      versions: {
        select: {
          id: true,
          versionLabel: true,
          requiresAcknowledgement: true,
          status: true,
        },
      },
    },
  });

  const templateMeta = new Map<
    string,
    { currentVersionLabel: string | null; requiresAcknowledgement: boolean }
  >();
  for (const t of templates) {
    const current =
      t.versions.find((v) => v.id === t.currentVersionId) ??
      t.versions.find((v) => v.status === "published") ??
      null;
    templateMeta.set(t.id, {
      currentVersionLabel: current?.versionLabel ?? null,
      requiresAcknowledgement: current?.requiresAcknowledgement ?? false,
    });
    const summary = summaries.get(t.id);
    if (summary && current) {
      summary.required = current.requiresAcknowledgement;
    }
  }

  // 2. Fetch active attachments for these templates
  const attachments = await prisma.organizationHandbookPolicy.findMany({
    where: {
      templateId: { in: templateIds },
      companyPolicyId: { not: null },
      companyPolicy: {
        deletedAt: null,
        status: { in: ["active", "published"] },
      },
    },
    select: {
      id: true,
      templateId: true,
      organizationId: true,
      companyPolicyId: true,
      companyPolicy: {
        select: {
          id: true,
          currentVersionId: true,
          status: true,
          targets: {
            select: { targetType: true, targetValue: true },
          },
          versions: {
            select: {
              id: true,
              versionLabel: true,
              requiresAcknowledgement: true,
              status: true,
            },
          },
        },
      },
    },
  });

  if (!attachments.length) {
    return summaries;
  }

  // Update assigned active entities count per template
  const attachmentsByTemplate = new Map<string, typeof attachments>();
  for (const att of attachments) {
    const list = attachmentsByTemplate.get(att.templateId) ?? [];
    list.push(att);
    attachmentsByTemplate.set(att.templateId, list);
  }

  for (const [tplId, atts] of attachmentsByTemplate.entries()) {
    const s = summaries.get(tplId);
    if (s) {
      s.assignedEntityCount = atts.length;
    }
  }

  type OrgWideItem = {
    templateId: string;
    organizationId: string;
    companyPolicyId: string;
    policyVersionId: string;
  };
  type CustomTargetItem = {
    templateId: string;
    organizationId: string;
    companyPolicyId: string;
    policyVersionId: string;
    targets: Array<{ targetType: string; targetValue: string }>;
  };

  const orgWideItems: OrgWideItem[] = [];
  const customItems: CustomTargetItem[] = [];

  for (const att of attachments) {
    const policy = att.companyPolicy;
    if (!policy) continue;

    const meta = templateMeta.get(att.templateId);
    const targetLabel = meta?.currentVersionLabel;

    // Match the active current version of the entity policy corresponding to template version
    const currentVersion =
      policy.versions.find((v) => v.id === policy.currentVersionId) ??
      (targetLabel ? policy.versions.find((v) => v.versionLabel === targetLabel) : null) ??
      policy.versions.find((v) => v.status === "published");

    if (!currentVersion) continue;

    const targets = policy.targets;
    const isOrgWide = !targets.length || targets.some((t) => t.targetType === "organization");

    if (isOrgWide) {
      orgWideItems.push({
        templateId: att.templateId,
        organizationId: att.organizationId,
        companyPolicyId: policy.id,
        policyVersionId: currentVersion.id,
      });
    } else {
      customItems.push({
        templateId: att.templateId,
        organizationId: att.organizationId,
        companyPolicyId: policy.id,
        policyVersionId: currentVersion.id,
        targets,
      });
    }
  }

  // 3. Process organization-wide items using batched database-side grouping
  if (orgWideItems.length > 0) {
    const orgIds = Array.from(new Set(orgWideItems.map((item) => item.organizationId)));
    const policyIds = Array.from(new Set(orgWideItems.map((item) => item.companyPolicyId)));
    const versionIds = Array.from(new Set(orgWideItems.map((item) => item.policyVersionId)));

    const memberCounts = await prisma.membership.groupBy({
      by: ["organizationId"],
      where: {
        organizationId: { in: orgIds },
        isEmployed: true,
        employmentStatus: { not: "exited" },
      },
      _count: { id: true },
    });
    const orgEligibleMap = new Map<string, number>();
    for (const row of memberCounts) {
      orgEligibleMap.set(row.organizationId, row._count.id);
    }

    const ackCounts = await prisma.companyPolicyAcknowledgement.groupBy({
      by: ["organizationId", "policyId", "policyVersionId"],
      where: {
        organizationId: { in: orgIds },
        policyId: { in: policyIds },
        policyVersionId: { in: versionIds },
        status: "acknowledged",
        membership: {
          organizationId: { in: orgIds },
          isEmployed: true,
          employmentStatus: { not: "exited" },
        },
      },
      _count: { id: true },
    });
    const ackMap = new Map<string, number>();
    for (const row of ackCounts) {
      const key = `${row.organizationId}:${row.policyId}:${row.policyVersionId}`;
      ackMap.set(key, row._count.id);
    }

    for (const item of orgWideItems) {
      const summary = summaries.get(item.templateId);
      if (!summary) continue;
      const eligible = orgEligibleMap.get(item.organizationId) ?? 0;
      const ackKey = `${item.organizationId}:${item.companyPolicyId}:${item.policyVersionId}`;
      const acked = ackMap.get(ackKey) ?? 0;
      summary.totalEmployees += eligible;
      summary.acknowledgedEmployees += acked;
    }
  }

  // 4. Process custom-targeted items with targeted symmetric applicability counts
  if (customItems.length > 0) {
    await Promise.all(
      customItems.map(async (item) => {
        const summary = summaries.get(item.templateId);
        if (!summary) return;

        const filter = applicableMembershipFilter(item.organizationId, item.targets);

        const [eligible, acked] = await Promise.all([
          prisma.membership.count({ where: filter }),
          prisma.companyPolicyAcknowledgement.count({
            where: {
              organizationId: item.organizationId,
              policyId: item.companyPolicyId,
              policyVersionId: item.policyVersionId,
              status: "acknowledged",
              membership: filter,
            },
          }),
        ]);

        summary.totalEmployees += eligible;
        summary.acknowledgedEmployees += acked;
      }),
    );
  }

  // 5. Compute pending employees and percentage
  for (const summary of summaries.values()) {
    summary.pendingEmployees = Math.max(0, summary.totalEmployees - summary.acknowledgedEmployees);
    summary.percentage =
      summary.totalEmployees > 0
        ? Math.round((summary.acknowledgedEmployees / summary.totalEmployees) * 100)
        : 0;
  }

  return summaries;
};
