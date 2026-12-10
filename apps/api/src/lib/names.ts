export const normalizeLabel = (value: string) => value.trim().replace(/\s+/g, " ");

export const normalizeNameKey = (value: string) => normalizeLabel(value).toLowerCase();

/**
 * Uniqueness scope for a job title's nameKey. Live titles are scoped to their
 * department; soft-deleted ones are moved into a per-row scope so the unique
 * index stops seeing them and the name becomes reusable.
 */
export const jobRoleParentKey = (departmentId: string) => `department:${departmentId}`;

export const deletedJobRoleParentKey = (roleId: string) => `deleted:${roleId}`;
