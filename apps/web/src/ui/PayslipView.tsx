import { Fragment, type ReactNode } from "react";
import { Info, Plus, X } from "lucide-react";
import downloadIcon from "../assets/payslip-download.svg";
import {
  formatDays,
  formatPayslipMoney as formatMoney,
  formatShortDate,
  STATUS_LABEL,
  withLeftOutLines,
  type PayslipDetail,
  type PayslipItem,
  type PayslipLineChange,
} from "../lib/payroll";
import TdsSteps from "./TdsSteps";

type Props = {
  slip: PayslipDetail;
  reviewer?: boolean;
  rowAction?: (item: PayslipItem) => ReactNode;
  /** Replaces the amount while someone is typing a new one. */
  rowAmount?: (item: PayslipItem) => ReactNode;
  /** A full-width row under a reimbursement, such as a reason to fill in. */
  rowDetail?: (item: PayslipItem) => ReactNode;
  onAdd?: (section: "earning" | "deduction") => void;
  onClose: () => void;
};

const FREQUENCY_TAG: Record<string, string> = {
  once: "Only once",
  quarterly: "Quarterly",
  half_yearly: "Half-yearly",
  yearly: "Yearly",
};

export function PayslipDrawerHeader({
  slip,
  downloading,
  onDownload,
  onClose,
}: {
  slip: PayslipDetail;
  downloading: boolean;
  onDownload: () => void;
  onClose: () => void;
}) {
  return (
    <header className="payrun-drawer-head">
      <h2>{slip.documentTitle}</h2>
      <div className="payrun-drawer-actions">
        <button
          type="button"
          className="payrun-download-btn"
          onClick={onDownload}
          disabled={downloading}
        >
          <img src={downloadIcon} width={16} height={16} alt="" />
          {downloading ? "Downloading…" : "Download PDF"}
        </button>
        <button type="button" className="payrun-icon-btn" onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>
      </div>
    </header>
  );
}

function SheetLines({
  title,
  items,
  currency,
  totalLabel,
  total,
  withRate,
  rowAction,
  rowAmount,
  rowDetail,
  reviewer,
  changes = [],
  addLabel,
  onAdd,
}: {
  title: string;
  items: Array<PayslipItem & { leftOut?: boolean }>;
  currency: string;
  totalLabel: string;
  total: number;
  withRate?: boolean;
  rowAction?: (item: PayslipItem) => ReactNode;
  rowAmount?: (item: PayslipItem) => ReactNode;
  rowDetail?: (item: PayslipItem) => ReactNode;
  reviewer?: boolean;
  changes?: PayslipLineChange[];
  addLabel?: string;
  onAdd?: () => void;
}) {
  const typed = (item: PayslipItem) =>
    changes.find((change) => change.componentId === item.componentId && change.amount !== null);
  const rowClass = (item: PayslipItem & { leftOut?: boolean }, hasDetail: boolean) =>
    [
      item.leftOut && "is-left-out",
      item.section === "reimbursement" && "is-stacked",
      hasDetail && "has-detail",
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  return (
    <section className="payslip-sheet-block">
      <h3>{title}</h3>
      <div className="payslip-sheet-table">
        <table>
          <thead>
            <tr>
              <th scope="col">Description</th>
              {withRate ? (
                <th className="num payslip-rate" scope="col">
                  Full month
                </th>
              ) : null}
              <th className="num" scope="col">
                Amount ({currency})
              </th>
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
              items.map((item) => {
                const change = typed(item);
                const detail = rowDetail?.(item);
                return (
                  <Fragment key={item.id}>
                    <tr className={rowClass(item, Boolean(detail))}>
                      <td>
                        <span className="payslip-line-label">{item.label}</span>
                        {item.payFrequency && FREQUENCY_TAG[item.payFrequency] ? (
                          <span className="payslip-tag">{FREQUENCY_TAG[item.payFrequency]}</span>
                        ) : null}
                        {item.leftOut ? <span className="payslip-tag">Not this month</span> : null}
                        {change && reviewer ? (
                          <span className="payslip-tag">
                            Edited · was{" "}
                            <span className="payslip-line-was">
                              {formatMoney(change.calculated, currency)}
                            </span>
                          </span>
                        ) : null}
                        {rowAction?.(item)}
                        {change && !reviewer ? (
                          <span className="payslip-line-reason">
                            Claimed {formatMoney(change.calculated, currency)}
                          </span>
                        ) : null}
                        {change?.reason && !detail ? (
                          <span className="payslip-line-reason">Reason: {change.reason}</span>
                        ) : null}
                      </td>
                      {withRate ? (
                        <td className="num muted payslip-rate">
                          {item.monthlyRate === null
                            ? "—"
                            : formatMoney(item.monthlyRate, currency)}
                        </td>
                      ) : null}
                      <td className="num">
                        {rowAmount?.(item) ?? (
                          <span className="payslip-line-amount">
                            {formatMoney(item.amount, currency)}
                          </span>
                        )}
                      </td>
                    </tr>
                    {detail ? (
                      <tr className="payslip-line-detail">
                        <td colSpan={withRate ? 3 : 2}>{detail}</td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })
            )}
            {onAdd ? (
              <tr className="payslip-add-row">
                <td colSpan={withRate ? 3 : 2}>
                  <button type="button" className="payslip-add" onClick={onAdd}>
                    <Plus size={14} aria-hidden /> {addLabel}
                  </button>
                </td>
              </tr>
            ) : null}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" colSpan={withRate ? 2 : 1}>
                {totalLabel}
              </th>
              <td className="num">{formatMoney(total, currency)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function Facts({ rows }: { rows: Array<[string, string | null]> }) {
  return (
    <dl className="payslip-sheet-facts">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <span aria-hidden="true">:</span>
            {value || "—"}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function PayslipView({
  slip,
  reviewer = false,
  rowAction,
  rowAmount,
  rowDetail,
  onAdd,
  onClose,
}: Props) {
  const isContractor = slip.documentKind === "payment_advice";
  const changes = reviewer
    ? slip.lineChanges
    : slip.lineChanges?.filter((row) => row.section === "reimbursement" && row.amount !== null);
  const bySection = (section: PayslipItem["section"]) =>
    withLeftOutLines(slip.items, section, changes);
  const money = (value: number) => formatMoney(value, slip.currency);
  const facts: Array<[string, string | null]> = [
    [isContractor ? "Name" : "Employee Name", slip.employee.name],
    [isContractor ? "Code" : "Employee Code", slip.employee.employeeNumber],
    ...(!isContractor ? [["Department", slip.employee.department] as [string, string | null]] : []),
    ["Designation", slip.employee.designation],
    ["Date of Joining", formatShortDate(slip.employee.joinedOn)],
    ...(slip.finalSettlement
      ? [["Last Working Day", formatShortDate(slip.employee.lastWorkingDay)] as [string, string]]
      : []),
  ];
  const formula = [
    { name: "Net Pay", value: slip.netPay, style: "net" },
    { name: "Gross Pay", value: slip.grossEarnings, style: "gross", operator: "=" },
    ...(slip.reimbursementTotal !== 0
      ? [
          {
            name: "Reimbursements",
            value: slip.reimbursementTotal,
            style: "reimbursement",
            operator: "+",
          },
        ]
      : []),
    { name: "Deductions", value: slip.totalDeductions, style: "deduction", operator: "−" },
  ];
  const sections = [
    {
      title: "Earnings",
      items: bySection("earning"),
      total: slip.grossEarnings,
      totalLabel: "Total Earnings",
      withRate: reviewer && !!rowAction,
      rowAction,
      rowAmount,
      changes,
      addLabel: "Add earning",
      onAdd: onAdd && (() => onAdd("earning")),
    },
    {
      title: "Deductions",
      items: bySection("deduction"),
      total: slip.totalDeductions,
      totalLabel: "Total Deductions",
      rowAction,
      rowAmount,
      changes,
      addLabel: "Add deduction",
      onAdd: onAdd && (() => onAdd("deduction")),
    },
    {
      title: "Reimbursements",
      items:
        slip.reimbursementTotal !== 0 || changes?.some((row) => row.section === "reimbursement")
          ? bySection("reimbursement")
          : [],
      total: slip.reimbursementTotal,
      totalLabel: "Total Reimbursements",
      optional: true,
      rowAction,
      rowAmount,
      rowDetail,
      changes,
    },
    {
      title: "Employer contributions (part of CTC)",
      items: bySection("employer_contribution"),
      total: slip.employerContributions,
      totalLabel: "Total Employer Contributions",
      optional: true,
    },
  ];
  const bank = [slip.identity.bankName, slip.identity.bankAccount].filter(Boolean).join(" · ");
  const lopDays = slip.unpaidLeaveDays + slip.manualLopDays;

  return (
    <article className="payslip-view">
      <header className="payslip-sheet-brand">
        <h3>{slip.company.entityName}</h3>
        <div>
          <strong>{slip.period.label}</strong>
          <span>{slip.documentTitle}</span>
          {slip.finalSettlement ? <strong>Full and Final Settlement</strong> : null}
          {reviewer ? (
            <span className={`payrun-status is-${slip.status}`}>{STATUS_LABEL[slip.status]}</span>
          ) : null}
        </div>
      </header>

      <Facts rows={facts} />

      <div className="payslip-formula" role="group" aria-label="Net pay calculation">
        {formula.map(({ name, value, style, operator }) => (
          <div className={`payslip-formula-term is-${style}`} key={name}>
            {operator ? (
              <span className="payslip-formula-operator" aria-hidden="true">
                {operator}
              </span>
            ) : null}
            <div>
              <span>{name}</span>
              <strong>{money(value)}</strong>
            </div>
          </div>
        ))}
      </div>

      {sections
        .filter((section) => !section.optional || section.items.length > 0)
        .map((section) => (
          <SheetLines
            key={section.title}
            currency={slip.currency}
            reviewer={reviewer}
            {...section}
          />
        ))}

      {slip.tds ? (
        <section className="payslip-sheet-block">
          <h3>How TDS was worked out</h3>
          <TdsSteps working={slip.tds} />
        </section>
      ) : null}

      <div className="payslip-sheet-net">
        <span>Net Pay</span>
        <strong>{money(slip.netPay)}</strong>
      </div>

      <Facts
        rows={[
          ["Bank Account", bank],
          ["PAN / Tax ID", slip.identity.taxIdentifier],
          ...(slip.identity.uan ? [["UAN", slip.identity.uan] as [string, string]] : []),
        ]}
      />

      {lopDays > 0 ? (
        <p className="payslip-footnote">
          Loss of pay for {formatDays(lopDays)} day(s)
          {slip.lopAmount > 0 ? ` · ${money(slip.lopAmount)} deducted from earnings` : ""}.
        </p>
      ) : null}

      {slip.authorizedBy ? (
        <div className="payslip-authorized">
          <strong>Authorized by</strong>
          {slip.authorizedBy.designation ? <span>{slip.authorizedBy.designation}</span> : null}
          <span>{slip.authorizedBy.name}</span>
        </div>
      ) : null}

      {reviewer && slip.notes.length ? (
        <ul className="payslip-notes">
          {slip.notes.map((note) => (
            <li
              key={note.message}
              className={
                note.code === "negative_net_pay" || note.code === "arrears_outdated"
                  ? "is-danger"
                  : ""
              }
            >
              <Info size={14} aria-hidden />
              {note.message}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="payslip-sheet-close">
        <button type="button" className="payrun-download-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </article>
  );
}
