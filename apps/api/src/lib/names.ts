export const normalizeLabel = (value: string) => value.trim().replace(/\s+/g, " ");

export const normalizeNameKey = (value: string) => normalizeLabel(value).toLowerCase();
