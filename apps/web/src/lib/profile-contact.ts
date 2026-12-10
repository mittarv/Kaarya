import {
  dialCodeForCountry,
  findCountryOption,
  isDialCodeOnlyPhone,
  matchingDialCode,
  type CountryOption,
} from "./country-options";

const DIGITS = /\d/g;

/** Normalize for E.164-ish checks: keep leading + and digits only. */
export const normalizePhone = (value: string | null | undefined) => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "";
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  return hasPlus ? `+${digits}` : digits;
};

export const validateMobileNumber = (
  value: string | null | undefined,
  countries: CountryOption[],
  country: string | null | undefined,
): string | null => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return "Enter a mobile number.";
  if (isDialCodeOnlyPhone(trimmed)) return "Enter the full mobile number after the dial code.";

  const normalized = normalizePhone(trimmed);
  const digitCount = (normalized.match(DIGITS) || []).length;
  const ownDial = matchingDialCode(trimmed);
  const dial = ownDial || dialCodeForCountry(countries, country);

  if (dial && !ownDial && trimmed.startsWith("+")) {
    const dialDigits = dial.replace(/\D/g, "");
    if (!normalized.replace(/\D/g, "").startsWith(dialDigits)) {
      return `Mobile number should start with ${dial}.`;
    }
  }

  // E.164 allows up to 15 digits including country code.
  if (digitCount < 8 || digitCount > 15) {
    return "Enter a valid mobile number (8–15 digits including country code).";
  }

  return null;
};

export const validatePostalCode = (
  value: string | null | undefined,
  countries: CountryOption[],
  country: string | null | undefined,
  { required = false }: { required?: boolean } = {},
): string | null => {
  const trimmed = value?.trim() ?? "";
  const match = findCountryOption(countries, country);
  const pattern = match?.postalPattern?.trim();
  const label = match?.postalLabel || "Postal code";

  if (!trimmed) {
    return required ? `Enter a ${label.toLowerCase()}.` : null;
  }
  if (pattern) {
    try {
      if (!new RegExp(pattern).test(trimmed)) {
        return match?.postalHint
          ? `${label} format: ${match.postalHint}.`
          : `Enter a valid ${label.toLowerCase()}.`;
      }
    } catch {
      // Ignore invalid catalog patterns.
    }
  }
  return null;
};
