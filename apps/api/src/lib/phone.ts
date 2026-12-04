/** Returns true when a phone string contains 8–15 digits (not empty or dial-code-only). */
export const hasValidPhoneDigits = (value: string | null | undefined): boolean => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return false;
  const digitCount = trimmed.replace(/\D/g, "").length;
  return digitCount >= 8 && digitCount <= 15;
};
