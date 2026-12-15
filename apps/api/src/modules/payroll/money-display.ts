const wholeUnits = { minimumFractionDigits: 0, maximumFractionDigits: 0 };
const localeFor = (currency: string) => (currency === "INR" ? "en-IN" : "en-US");

/** Round for presentation only, with half units moving away from zero. */
export const roundPayrollAmount = (value: number) => {
  const magnitude = Math.round(Math.abs(value));
  return magnitude === 0 ? 0 : value < 0 ? -magnitude : magnitude;
};

export const formatPayrollNumber = (value: number, currency = "INR") =>
  roundPayrollAmount(value).toLocaleString(localeFor(currency.toUpperCase()), wholeUnits);

export const formatPayrollMoney = (value: number, currency: string) => {
  const code = currency.trim().toUpperCase() || "INR";
  try {
    return roundPayrollAmount(value).toLocaleString(localeFor(code), {
      ...wholeUnits,
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
    });
  } catch {
    return `${code} ${formatPayrollNumber(value, code)}`;
  }
};
