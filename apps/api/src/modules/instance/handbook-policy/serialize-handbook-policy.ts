import type {
  HandbookPolicyTemplate,
  HandbookPolicyTemplateVersion,
} from "../../../generated/prisma/client.js";
import type { TemplateAcknowledgementSummary } from "../../organization/org-handbook-policies.js";

type VersionRow = Pick<
  HandbookPolicyTemplateVersion,
  | "id"
  | "templateId"
  | "versionLabel"
  | "effectiveOn"
  | "status"
  | "requiresAcknowledgement"
  | "body"
  | "externalUrl"
  | "fileName"
  | "mimeType"
  | "fileSize"
  | "storageKey"
  | "publishedAt"
  | "createdAt"
>;

type TemplateRow = Pick<
  HandbookPolicyTemplate,
  "id" | "title" | "category" | "status" | "currentVersionId" | "createdAt" | "updatedAt"
> & {
  versions?: VersionRow[];
  _count?: { organizationAttachments?: number };
};

const dateOnly = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);
const iso = (value: Date | null) => (value ? value.toISOString() : null);

export const serializeHandbookVersion = (row: VersionRow) => ({
  id: row.id,
  templateId: row.templateId,
  versionLabel: row.versionLabel,
  effectiveOn: dateOnly(row.effectiveOn),
  status: row.status,
  requiresAcknowledgement: row.requiresAcknowledgement,
  body: row.body ?? null,
  externalUrl: row.externalUrl ?? null,
  fileName: row.fileName ?? null,
  mimeType: row.mimeType ?? null,
  fileSize: row.fileSize ?? null,
  hasFile: Boolean(row.storageKey),
  hasLink: Boolean(row.externalUrl),
  publishedAt: iso(row.publishedAt),
  createdAt: iso(row.createdAt),
});

export const serializeHandbookTemplate = (
  row: TemplateRow,
  acknowledgement?: TemplateAcknowledgementSummary,
) => {
  const versions = row.versions ?? [];
  const current = versions.find((version) => version.id === row.currentVersionId) ?? null;
  const attachedEntityCount = row._count?.organizationAttachments ?? 0;
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    status: row.status,
    currentVersionId: row.currentVersionId,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    currentVersion: current ? serializeHandbookVersion(current) : null,
    versions: versions.map(serializeHandbookVersion),
    attachedEntityCount,
    acknowledgement: acknowledgement ?? {
      required: current?.requiresAcknowledgement ?? false,
      totalEmployees: 0,
      acknowledgedEmployees: 0,
      pendingEmployees: 0,
      percentage: 0,
      assignedEntityCount: attachedEntityCount,
    },
  };
};
