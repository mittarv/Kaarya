export const sectionIsDirty = (
  keys: readonly string[],
  form: Record<string, string>,
  snapshot: Record<string, string>,
) => keys.some((key) => (form[key] ?? "") !== (snapshot[key] ?? ""));

export const restoreSection = (
  keys: readonly string[],
  form: Record<string, string>,
  snapshot: Record<string, string>,
) => {
  const next = { ...form };
  for (const key of keys) next[key] = snapshot[key] ?? "";
  return next;
};

export const cancelSectionEdit = (
  keys: readonly string[],
  form: Record<string, string>,
  snapshot: Record<string, string>,
) => ({
  form: restoreSection(keys, form, snapshot),
  editing: false as const,
});

export const resolveSectionChange = (input: {
  dirty: boolean;
  discard: boolean;
  currentSection: string;
  nextSection: string;
}) => {
  if (!input.dirty) {
    return { section: input.nextSection, editing: false, blocked: false };
  }
  if (!input.discard) {
    return { section: input.currentSection, editing: true, blocked: true };
  }
  return { section: input.nextSection, editing: false, blocked: false };
};

export const keepDraftOnFailure = <T>(draft: T) => draft;
