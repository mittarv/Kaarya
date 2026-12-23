import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { formatAmount } from "../lib/salary-structure";
import type { TdsWorking } from "../lib/salary-tds";

const money = (value: number) => formatAmount(value, "INR");
const less = (value: number) => `− ${money(value)}`;

const lakh = (value: number) =>
  (value / 100_000).toLocaleString("en-IN", { maximumFractionDigits: 2 });

type Row = [label: string, value: string, kind?: "total"];

const Rows = ({ rows, children }: { rows: Row[]; children?: ReactNode }) => (
  <dl>
    {rows.map(([label, value, kind]) => (
      <div key={label} className={kind ? "is-total" : undefined}>
        <dt>{label}</dt>
        <dd>{value}</dd>
      </div>
    ))}
    {children}
  </dl>
);

/** How a month's TDS was worked out, step by step. Steps without an amount are left out. */
export default function TdsSteps({ working: w }: { working: TdsWorking }) {
  const step = (label: string, amount: number, show = money): Row[] =>
    amount ? [[label, show(amount)]] : [];
  return (
    <div className="tds-steps">
      <Rows
        rows={[
          ...step(`Gross earnings from ${w.previousCompany}`, w.previousPay),
          ...step("Salary on earlier payslips", w.paidIncome),
          ...step("Salary paid before Kaarya", w.ownPay),
          ["Taxable salary this month", money(w.thisMonth)],
          ...step("Expected salary until March", w.expected),
          [
            w.previousPay ? "Salary from both companies" : "Salary from this company",
            money(w.income),
            "total",
          ],
          ...step("Standard deduction", w.standardDeduction, less),
          ["Taxable salary", money(w.taxable), "total"],
        ]}
      />
      {w.slabs.length ? (
        <details>
          <summary>
            <span>
              Tax from slabs <ChevronDown size={14} aria-hidden />
            </span>
            <span>{money(w.tax)}</span>
          </summary>
          <dl>
            <div>
              <dt>Slab</dt>
              <dd>Rate</dd>
              <dd>Tax</dd>
            </div>
            {w.slabs.map((slab) => (
              <div key={slab.from}>
                <dt>
                  {slab.from ? `${lakh(slab.from)} to` : "Up to"} {lakh(slab.from + slab.amount)}{" "}
                  lakh
                </dt>
                <dd>{slab.rate}%</dd>
                <dd>{money(slab.tax)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
      <Rows
        rows={[
          ...step("Tax rebate", w.relief, less),
          ...step("Surcharge", w.surcharge),
          ...step(`Cess at ${w.cessRate}%`, w.cess),
          ["TDS for the tax year", money(w.total), "total"],
          ...step("Already deducted in payslips", w.withheld, less),
          ...step("Deducted before Kaarya", w.ownTax, less),
          ...step(`Deducted by ${w.previousCompany}`, w.previousTax, less),
          ["Left to deduct", money(w.due), "total"],
        ]}
      >
        <div className="is-result">
          <dt>
            TDS this month ({w.months} {w.months === 1 ? "month" : "months"} left)
          </dt>
          <dd>{money(w.amount)}</dd>
        </div>
      </Rows>
    </div>
  );
}
