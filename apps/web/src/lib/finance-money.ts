type Amount = string | number | null | undefined;

const wholeUnits = { minimumFractionDigits: 0, maximumFractionDigits: 0 };
const localeFor = (currency: string) => (currency === "INR" ? "en-IN" : undefined);

/** Round half units away from zero and display amounts below half a unit as zero. */
export const roundFinanceAmount = (value: number) => {
  const magnitude = Math.round(Math.abs(value));
  return magnitude === 0 ? 0 : value < 0 ? -magnitude : magnitude;
};

export const formatFinanceNumber = (value: Amount, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  return roundFinanceAmount(amount).toLocaleString(localeFor(currency.toUpperCase()), wholeUnits);
};

export const formatFinanceMoney = (value: Amount, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  const code = currency.trim().toUpperCase() || "INR";
  const rounded = roundFinanceAmount(amount);
  try {
    return rounded.toLocaleString(localeFor(code), {
      ...wholeUnits,
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
    });
  } catch {
    return `${code} ${formatFinanceNumber(rounded, code)}`;
  }
};

/** Payslip amounts with paise, so every line adds up to its total. */
export const formatFinanceMoneyExact = (value: Amount, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  const code = currency.trim().toUpperCase() || "INR";
  const exact = { minimumFractionDigits: 2, maximumFractionDigits: 2 };
  const rounded = Math.round(Math.abs(amount) * 100) / 100;
  const signed = amount < 0 && rounded !== 0 ? -rounded : rounded;
  try {
    return signed.toLocaleString(localeFor(code), {
      ...exact,
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
    });
  } catch {
    return `${code} ${signed.toLocaleString(localeFor(code), exact)}`;
  }
};
