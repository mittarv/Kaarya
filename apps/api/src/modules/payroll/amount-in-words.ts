const ONES = [
  "",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
  "Ten",
  "Eleven",
  "Twelve",
  "Thirteen",
  "Fourteen",
  "Fifteen",
  "Sixteen",
  "Seventeen",
  "Eighteen",
  "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

const belowHundred = (n: number) =>
  n < 20 ? ONES[n]! : [TENS[Math.floor(n / 10)]!, ONES[n % 10]!].filter(Boolean).join(" ");

const belowThousand = (n: number) => {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? belowHundred(rest) : ""]
    .filter(Boolean)
    .join(" ");
};

/** Indian grouping: thousand, lakh, crore (crores can exceed 99). */
const indianWords = (n: number): string => {
  if (n === 0) return "Zero";
  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1000);
  const rest = n % 1000;
  return [
    crore ? `${indianWords(crore)} Crore` : "",
    lakh ? `${belowHundred(lakh)} Lakh` : "",
    thousand ? `${belowHundred(thousand)} Thousand` : "",
    rest ? belowThousand(rest) : "",
  ]
    .filter(Boolean)
    .join(" ");
};

const internationalWords = (n: number): string => {
  if (n === 0) return "Zero";
  const scales = ["", "Thousand", "Million", "Billion", "Trillion"];
  const parts: string[] = [];
  let remaining = n;
  for (let index = 0; remaining > 0 && index < scales.length; index += 1) {
    const chunk = remaining % 1000;
    if (chunk) parts.unshift([belowThousand(chunk), scales[index]].filter(Boolean).join(" "));
    remaining = Math.floor(remaining / 1000);
  }
  return parts.join(" ");
};

const UNITS: Record<string, { major: string; minor: string }> = {
  INR: { major: "Rupees", minor: "Paise" },
  USD: { major: "Dollars", minor: "Cents" },
  EUR: { major: "Euros", minor: "Cents" },
  GBP: { major: "Pounds", minor: "Pence" },
  AED: { major: "Dirhams", minor: "Fils" },
  SGD: { major: "Dollars", minor: "Cents" },
};

/** "Rupees Seventy Seven Thousand Six Hundred and Fifty Paise Only" */
export const amountInWords = (value: number, currency: string) => {
  const code = currency.toUpperCase();
  const units = UNITS[code] ?? { major: code, minor: "Cents" };
  const negative = value < 0;
  const cents = Math.round(Math.abs(value) * 100);
  const major = Math.floor(cents / 100);
  const minor = cents % 100;
  const words = code === "INR" ? indianWords(major) : internationalWords(major);
  const minorPart = minor ? ` and ${belowHundred(minor)} ${units.minor}` : "";
  return `${negative ? "Minus " : ""}${units.major} ${words}${minorPart} Only`;
};
