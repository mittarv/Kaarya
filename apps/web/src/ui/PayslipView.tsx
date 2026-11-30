import type { ReactNode } from "react";
import { Info } from "lucide-react";
import {
  formatDays,
  formatMoney,
  formatShortDate,
  STATUS_LABEL,
  type PayslipDetail,
  type PayslipItem,
} from "../lib/payroll";

type Props = {
  slip: PayslipDetail;
  /** Payroll reviewers see status and calculation notes; employees do not. */
  reviewer?: boolean;
  /** Rendered after an earning or deduction row, e.g. a remove button for adjustments. */
  rowAction?: (item: PayslipItem) => ReactNode;
  /** Document layout used when a name is opened from a payroll run. */
  variant?: "default" | "sheet";
  onClose?: () => void;
};

const FREQUENCY_TAG: Record<string, string> = {
  quarterly: "Quarterly",
  half_yearly: "Half-yearly",
  yearly: "Yearly",
};

function Lines({
  title,
  items,
  currency,
  total,
  withRate,
  rowAction,
  muted,
}: {
  title: string;
  items: PayslipItem[];
  currency: string;
  total?: { label: string; value: number };
  withRate?: boolean;
  rowAction?: (item: PayslipItem) => ReactNode;
  muted?: boolean;
}) {
  if (items.length === 0 && !total) return null;
  return (
    <section className={`payslip-lines${muted ? " is-muted" : ""}`}>
      <table>
        <thead>
          <tr>
            <th>{title}</th>
            {withRate ? <th className="num">Full month</th> : null}
            <th className="num">{withRate ? "This month" : "Amount"}</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={withRate ? 3 : 2} className="payslip-lines-empty">
                None
              </td>
            </tr>
          ) : (
            items.map((item) => (
              <tr key={item.id}>
                <td>
                  <span className="payslip-line-label">{item.label}</span>
                  {item.source === "adjustment" ? (
                    <span className="payslip-tag">One-off</span>
                  ) : null}
                  {item.payFrequency && FREQUENCY_TAG[item.payFrequency] ? (
                    <span className="payslip-tag">{FREQUENCY_TAG[item.payFrequency]}</span>
                  ) : null}
                  {rowAction ? rowAction(item) : null}
                </td>
                {withRate ? (
                  <td className="num muted">
                    {item.monthlyRate === null ? "—" : formatMoney(item.monthlyRate, currency)}
                  </td>
                ) : null}
                <td className="num">{formatMoney(item.amount, currency)}</td>
              </tr>
            ))
          )}
        </tbody>
        {total ? (
          <tfoot>
            <tr>
              <td>{total.label}</td>
              {withRate ? <td /> : null}
              <td className="num">{formatMoney(total.value, currency)}</td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </section>
  );
}

const periodRange = (start: string, end: string) => {
  const from = formatShortDate(start);
  const to = formatShortDate(end);
  const fromYear = from.slice(-4);
  const toYear = to.slice(-4);
  if (fromYear === toYear && from.endsWith(fromYear)) {
    return `${from.slice(0, -5)} – ${to}`;
  }
  return `${from} – ${to}`;
};

const maskAccount = (value: string | null) => {
  if (!value) return null;
  const compact = value.replace(/\s+/g, "");
  if (compact.length <= 4) return compact;
  return `XXXX${compact.slice(-4)}`;
};

function SheetLines({
  title,
  items,
  currency,
  totalLabel,
  total,
  emphasizeTotal,
  withRate,
  muted,
  rowAction,
}: {
  title: string;
  items: PayslipItem[];
  currency: string;
  totalLabel?: string;
  total?: number;
  emphasizeTotal?: boolean;
  withRate?: boolean;
  muted?: boolean;
  rowAction?: (item: PayslipItem) => ReactNode;
}) {
  if (items.length === 0 && !total) return null;
  const columns = withRate ? 3 : 2;
  return (
    <section className={`payslip-sheet-block${muted ? " is-muted" : ""}`}>
      <h3>{title}</h3>
      <table>
        <thead>
          <tr>
            <th>Description</th>
            {withRate ? <th className="num">Full month</th> : null}
            <th className="num">Amount ({currency || "INR"})</th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={columns} className="payslip-lines-empty">
                None
              </td>
            </tr>
          ) : (
            items.map((item) => (
              <tr key={item.id}>
                <td>
                  <span className="payslip-line-label">{item.label}</span>
                  {item.source === "adjustment" ? (
                    <span className="payslip-tag">One-off</span>
                  ) : null}
                  {item.payFrequency && FREQUENCY_TAG[item.payFrequency] ? (
                    <span className="payslip-tag">{FREQUENCY_TAG[item.payFrequency]}</span>
                  ) : null}
                  {rowAction ? rowAction(item) : null}
                </td>
                {withRate ? (
                  <td className="num muted">
                    {item.monthlyRate === null ? "—" : formatMoney(item.monthlyRate, currency)}
                  </td>
                ) : null}
                <td className="num">{formatMoney(item.amount, currency)}</td>
              </tr>
            ))
          )}
        </tbody>
        {totalLabel !== undefined && total !== undefined ? (
          <tfoot>
            <tr className={emphasizeTotal ? "is-emphasis" : undefined}>
              <td>{totalLabel}</td>
              {withRate ? <td /> : null}
              <td className="num">{formatMoney(total, currency)}</td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </section>
  );
}

export default function PayslipView({
  slip,
  reviewer = false,
  rowAction,
  variant = "default",
  onClose,
}: Props) {
  const section = (name: PayslipItem["section"]) =>
    slip.items.filter((item) => item.section === name);
  const lopDays = slip.unpaidLeaveDays + slip.manualLopDays;
  if (variant === "sheet") {
    const bank = [slip.identity.bankName, maskAccount(slip.identity.bankAccount)]
      .filter(Boolean)
      .join(" · ");
    const facts: Array<[string, string]> = [
      ["Employee Name", slip.employee.name],
      ["Employee Code", slip.employee.employeeNumber || "—"],
      ["Department", slip.employee.department || "—"],
      ["Designation", slip.employee.designation || "—"],
      ["Date of Joining", formatShortDate(slip.employee.joinedOn)],
      ["Payroll Period", periodRange(slip.period.start, slip.period.end)],
    ];
    return (
      <article className="payslip-view is-sheet">
        <header className="payslip-sheet-brand">
          <h2>{slip.company.name}</h2>
          <div>
            <strong>{slip.period.label}</strong>
            <span>Payroll Slip</span>
            {reviewer ? (
              <span className={`payrun-status is-${slip.status}`}>{STATUS_LABEL[slip.status]}</span>
            ) : null}
          </div>
        </header>

        <dl className="payslip-sheet-facts">
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <span aria-hidden="true">:</span>
                {value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="payslip-days" aria-label="Pay period days">
          <div>
            <span>Days in month</span>
            <strong>{slip.daysInPeriod}</strong>
          </div>
          <div>
            <span>Days employed</span>
            <strong>{formatDays(slip.employedDays)}</strong>
          </div>
          <div>
            <span>Loss-of-pay days</span>
            <strong>{formatDays(lopDays)}</strong>
          </div>
          <div>
            <span>Paid days</span>
            <strong>{formatDays(slip.paidDays)}</strong>
          </div>
        </div>
        <p className="payslip-footnote">
          Unpaid leave {formatDays(slip.unpaidLeaveDays)} day(s) · Extra loss of pay{" "}
          {formatDays(slip.manualLopDays)} day(s)
          {slip.lopAmount > 0
            ? ` · ${formatMoney(slip.lopAmount, slip.currency)} deducted from earnings`
            : ""}
          .
        </p>

        <SheetLines
          title="Earnings"
          items={section("earning")}
          currency={slip.currency}
          totalLabel="Total Earnings"
          total={slip.grossEarnings}
          emphasizeTotal
          withRate
          rowAction={rowAction}
        />
        <SheetLines
          title="Deductions"
          items={section("deduction")}
          currency={slip.currency}
          totalLabel="Total Deductions"
          total={slip.totalDeductions}
          rowAction={rowAction}
        />
        {section("reimbursement").length ? (
          <SheetLines
            title="Reimbursements"
            items={section("reimbursement")}
            currency={slip.currency}
            totalLabel="Total Reimbursements"
            total={slip.reimbursementTotal}
          />
        ) : null}

        <section className="payslip-sheet-net">
          <span>Net Pay</span>
          <strong>{formatMoney(slip.netPay, slip.currency)}</strong>
        </section>

        <SheetLines
          title="Employer contributions (part of CTC, not paid out)"
          items={section("employer_contribution")}
          currency={slip.currency}
          muted
        />

        <dl className="payslip-sheet-facts is-after">
          <div>
            <dt>Bank Account</dt>
            <dd>
              <span aria-hidden="true">:</span>
              {bank || "—"}
            </dd>
          </div>
          <div>
            <dt>PAN Number</dt>
            <dd>
              <span aria-hidden="true">:</span>
              {slip.identity.taxIdentifier || "—"}
            </dd>
          </div>
        </dl>

        {reviewer && slip.notes.length ? (
          <ul className="payslip-notes">
            {slip.notes.map((note) => (
              <li key={note.code} className={note.code === "negative_net_pay" ? "is-danger" : ""}>
                <Info size={14} aria-hidden />
                {note.message}
              </li>
            ))}
          </ul>
        ) : null}

        {onClose ? (
          <div className="payslip-sheet-close">
            <button type="button" onClick={onClose}>
              Close
            </button>
          </div>
        ) : null}
      </article>
    );
  }

  const details: Array<[string, string]> = [
    ["Employee", slip.employee.name],
    ["Employee code", slip.employee.employeeNumber || "—"],
    ["Department", slip.employee.department || "—"],
    ["Designation", slip.employee.designation || "—"],
    ["Date of joining", formatShortDate(slip.employee.joinedOn)],
    ["PAN", slip.identity.taxIdentifier || "—"],
    ["UAN", slip.identity.uan || "—"],
    [
      "Bank account",
      [slip.identity.bankName, slip.identity.bankAccount].filter(Boolean).join(" · ") || "—",
    ],
  ];

  return (
    <article className="payslip-view">
      <header className="payslip-head">
        <div>
          <h2>{slip.company.name}</h2>
          {slip.company.addressLines.length ? <p>{slip.company.addressLines.join(", ")}</p> : null}
        </div>
        <div className="payslip-head-period">
          <span>Payslip</span>
          <strong>{slip.period.label}</strong>
          {reviewer ? (
            <span className={`payrun-status is-${slip.status}`}>{STATUS_LABEL[slip.status]}</span>
          ) : null}
        </div>
      </header>

      <dl className="payslip-details">
        {details.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <div className="payslip-days">
        <div>
          <span>Days in month</span>
          <strong>{slip.daysInPeriod}</strong>
        </div>
        <div>
          <span>Days employed</span>
          <strong>{formatDays(slip.employedDays)}</strong>
        </div>
        <div>
          <span>Loss-of-pay days</span>
          <strong>{formatDays(lopDays)}</strong>
        </div>
        <div>
          <span>Paid days</span>
          <strong>{formatDays(slip.paidDays)}</strong>
        </div>
      </div>

      <Lines
        title="Earnings"
        items={section("earning")}
        currency={slip.currency}
        total={{ label: "Gross earnings", value: slip.grossEarnings }}
        withRate
        rowAction={rowAction}
      />
      <Lines
        title="Deductions"
        items={section("deduction")}
        currency={slip.currency}
        total={{ label: "Total deductions", value: slip.totalDeductions }}
        rowAction={rowAction}
      />
      {section("reimbursement").length ? (
        <Lines
          title="Reimbursements"
          items={section("reimbursement")}
          currency={slip.currency}
          total={{ label: "Total reimbursements", value: slip.reimbursementTotal }}
        />
      ) : null}

      <section className="payslip-net">
        <div className="payslip-net-main">
          <div className="payslip-net-label-col">
            <span className="payslip-net-title">Net Pay</span>
            <em className="payslip-net-words">{slip.netPayInWords}</em>
          </div>
          <strong className="payslip-net-amount">{formatMoney(slip.netPay, slip.currency)}</strong>
        </div>
        <p className="payslip-net-formula">
          {formatMoney(slip.grossEarnings, slip.currency)} Gross Earnings −{" "}
          {formatMoney(slip.totalDeductions, slip.currency)} Deductions
          {slip.reimbursementTotal
            ? ` + ${formatMoney(slip.reimbursementTotal, slip.currency)} Reimbursements`
            : ""}
        </p>
      </section>

      {lopDays > 0 && slip.lopAmount > 0 ? (
        <p className="payslip-footnote">
          Loss of pay for {formatDays(lopDays)} day(s) reduced earnings by{" "}
          {formatMoney(slip.lopAmount, slip.currency)}.
        </p>
      ) : null}

      {section("employer_contribution").length ? (
        <Lines
          title="Employer contributions (part of CTC, not paid out)"
          items={section("employer_contribution")}
          currency={slip.currency}
          muted
        />
      ) : null}

      {reviewer && slip.notes.length ? (
        <ul className="payslip-notes">
          {slip.notes.map((note) => (
            <li key={note.code} className={note.code === "negative_net_pay" ? "is-danger" : ""}>
              <Info size={14} aria-hidden />
              {note.message}
            </li>
          ))}
        </ul>
      ) : null}
    </article>
  );
}
