const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export type ParsedPayslipFileName = {
  /** Possible employee codes, longest first. Codes and names can both contain hyphens. */
  employeeCodes: string[];
  periodYear: number;
  periodMonth: number;
};

const validPeriod = (year: number, month: number) =>
  Number.isInteger(year) && year >= 2000 && year <= 2100 && month >= 1 && month <= 12;

/** "Asha-DEMO-01" gives "Asha-DEMO-01", "DEMO-01" and "01". */
const codesFrom = (prefix: string) => {
  const parts = prefix.split("-");
  return parts.map((_, index) => parts.slice(index).join("-").trim()).filter(Boolean);
};

/** Razorpay files look like `Amitosh Kumar-SSA-Aug 2026-Payslip.pdf`. */
export const parseImportedPayslipFileName = (fileName: string): ParsedPayslipFileName | null => {
  const base = fileName.replace(/^.*[/\\]/, "").trim();
  const named = /^(.*-[^-]+)-([A-Za-z]{3,9})\s+(\d{4})-Payslip\.pdf$/i.exec(base);
  if (named) {
    const month = MONTHS[named[2]!.toLowerCase()];
    const year = Number(named[3]);
    if (month && validPeriod(year, month)) {
      return { employeeCodes: codesFrom(named[1]!), periodYear: year, periodMonth: month };
    }
  }
  const iso = /^(.*-[^-]+)-(\d{4})-(\d{2})(?:-Payslip)?\.pdf$/i.exec(base);
  if (iso) {
    const year = Number(iso[2]);
    const month = Number(iso[3]);
    if (validPeriod(year, month)) {
      return { employeeCodes: codesFrom(iso[1]!), periodYear: year, periodMonth: month };
    }
  }
  return null;
};
