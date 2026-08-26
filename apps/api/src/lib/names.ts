export const normalizeLabel = (value: string) => value.trim().replace(/\s+/g, " ");

export const normalizeNameKey = (value: string) => normalizeLabel(value).toLowerCase();

export const jobRoleParentKey = (departmentId: string, jobPositionId: string | null) =>
  jobPositionId ? `position:${jobPositionId}` : `department:${departmentId}`;
