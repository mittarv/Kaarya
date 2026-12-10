export const looksMaskedText = (value: string) => value.includes("*");

/** An in-progress edit must stay in the save payload after the field is masked again. */
export function sensitiveEditSurvivesHide(current: string, revealedOriginal: string | undefined) {
  return revealedOriginal !== undefined && current !== revealedOriginal;
}

export function sensitiveVisibleValue({
  masked,
  revealed,
  value,
  maskedOriginal,
  plainValue,
}: {
  masked: boolean;
  revealed: boolean;
  value: string;
  maskedOriginal: string;
  plainValue: string | null;
}) {
  const isLocked = masked && !revealed;
  if (isLocked) {
    return maskedOriginal;
  }
  if (value !== maskedOriginal) {
    return value;
  }
  return plainValue ?? value;
}

export function nextMaskedOriginal({
  masked,
  revealed,
  value,
  plainValue,
  current,
}: {
  masked: boolean;
  revealed: boolean;
  value: string;
  plainValue: string | null;
  current: string;
}) {
  if (!masked) {
    return current;
  }
  if (plainValue !== null && (value === plainValue || !looksMaskedText(value))) {
    return current;
  }
  if (!revealed) {
    return value;
  }
  return current;
}
