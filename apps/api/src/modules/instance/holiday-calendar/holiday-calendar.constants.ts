export const HOLIDAY_TYPES = ["public", "company", "optional", "mandatory", "regional"] as const;
export type HolidayType = (typeof HOLIDAY_TYPES)[number];

export const HOLIDAY_TYPE_LABELS: Record<HolidayType, string> = {
  public: "Public",
  company: "Company",
  optional: "Optional",
  mandatory: "Mandatory",
  regional: "Regional",
};

export const isHolidayType = (value: string): value is HolidayType =>
  (HOLIDAY_TYPES as readonly string[]).includes(value);

export const HOLIDAY_CALENDAR_MESSAGES = {
  nameRequired: "Calendar name is required.",
  yearRequired: "Year is required.",
  yearInvalid: "Enter a year between 2000 and 2100.",
  yearNotCurrentOrFuture: "Select the current year or a future year.",
  countryRequired: "Country is required.",
  countryInvalid: "Select a valid country.",
  statusInvalid: "Select Active or Inactive.",
  scopeExists: "A holiday calendar already exists for this country and year.",
  copyExists: (year: number) => `A holiday calendar for this country already exists for ${year}.`,
  notFound: "Holiday calendar not found.",
  countryLocked:
    "This calendar already has holidays. Confirm before changing the country, or remove holidays first.",
  holidayNameRequired: "Holiday name is required.",
  holidayDateRequired: "Holiday date is required.",
  holidayDateInvalid: "Enter a valid holiday date (YYYY-MM-DD).",
  holidayTypeRequired: "Holiday type is required.",
  holidayTypeInvalid: "Select Public, Company, Optional, Mandatory, or Regional.",
  holidayDateYearMismatch: "Holiday date must fall in the calendar year.",
  holidayDateExists: "Holiday already exists for this date in the selected calendar.",
  holidayNotFound: "Holiday not found.",
  fieldsInvalid: "Please correct the highlighted fields.",
  serverError: "Something went wrong. Please try again.",
} as const;
