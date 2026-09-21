type VersionRow = {
  id: string;
  policyId: string;
  versionLabel: string;
  effectiveOn: Date | null;
  status: string;
  requiresAcknowledgement: boolean;
  body: string | null;
  fileName: string | null;
  mimeType: string | null;
  fileSize: number | null;
  storageKey: string | null;
  publishedAt: Date | null;
  scheduledFor: Date | null;
  createdAt: Date;
};

type TargetRow = { id: string; targetType: string; targetValue: string };

type PolicyRow = {
  id: string;
  title: string;
  category: string;
  status: string;
  currentVersionId: string | null;
  createdAt: Date;
  updatedAt: Date;
  versions?: VersionRow[];
  targets?: TargetRow[];
};

const dateOnly = (value: Date | null) => (value ? value.toISOString().slice(0, 10) : null);
const iso = (value: Date | null) => (value ? value.toISOString() : null);

export const serializeTarget = (row: TargetRow) => ({
  id: row.id,
  targetType: row.targetType,
  targetValue: row.targetValue,
});

export const serializePolicyVersion = (row: VersionRow) => ({
  id: row.id,
  policyId: row.policyId,
  versionLabel: row.versionLabel,
  effectiveOn: dateOnly(row.effectiveOn),
  status: row.status,
  requiresAcknowledgement: row.requiresAcknowledgement,
  body: row.body ?? null,
  hasFile: Boolean(row.storageKey),
  fileName: row.fileName ?? null,
  mimeType: row.mimeType ?? null,
  fileSize: row.fileSize ?? null,
  publishedAt: iso(row.publishedAt),
  scheduledFor: iso(row.scheduledFor),
  createdAt: iso(row.createdAt),
});

export const serializePolicy = (row: PolicyRow) => {
  const versions = row.versions ?? [];
  const current = versions.find((version) => version.id === row.currentVersionId) ?? null;
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    status: row.status,
    currentVersionId: row.currentVersionId,
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    currentVersion: current ? serializePolicyVersion(current) : null,
    versions: versions.map(serializePolicyVersion),
    targets: (row.targets ?? []).map(serializeTarget),
  };
};

type AnnouncementRow = {
  id: string;
  title: string;
  content: string;
  status: string;
  publishedAt: Date | null;
  scheduledFor: Date | null;
  createdAt: Date;
  updatedAt: Date;
  targets?: TargetRow[];
};

export const serializeAnnouncement = (
  row: AnnouncementRow,
  extra: { read?: boolean; readAt?: Date | null } = {},
) => ({
  id: row.id,
  title: row.title,
  content: row.content,
  status: row.status,
  publishedAt: iso(row.publishedAt),
  scheduledFor: iso(row.scheduledFor),
  createdAt: iso(row.createdAt),
  updatedAt: iso(row.updatedAt),
  targets: (row.targets ?? []).map(serializeTarget),
  read: extra.read ?? undefined,
  readAt: extra.readAt ? iso(extra.readAt) : undefined,
});

type AckRow = {
  id: string;
  policyId: string;
  policyVersionId: string;
  status: string;
  acknowledgedAt: Date | null;
  effectiveOnSnapshot: Date | null;
  createdAt: Date;
};

export const serializeAcknowledgement = (row: AckRow) => ({
  id: row.id,
  policyId: row.policyId,
  policyVersionId: row.policyVersionId,
  status: row.status,
  acknowledgedAt: iso(row.acknowledgedAt),
  effectiveOnSnapshot: dateOnly(row.effectiveOnSnapshot),
  createdAt: iso(row.createdAt),
});
