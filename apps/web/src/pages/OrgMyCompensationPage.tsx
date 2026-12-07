import { Fragment, useEffect, useState } from "react";
import { Calendar, ChevronDown, FileText, History, Layers, Wallet, X } from "lucide-react";
import { api } from "../lib/api";
import { formatDmy } from "../lib/dates";
import { useAppSnackbar } from "../lib/app-snackbar";
import { breakupTotals, formatPayout } from "../lib/salary-structure";
import LoadingMark from "../ui/LoadingMark";
import PagedTable from "../ui/PagedTable";

type Compensation = {
  id: string;
  templateName: string;
  annualCtc: string;
  currency: string;
  effectiveFrom: string;
  status: string;
  lines?: Array<{
    componentName: string;
    componentType: string;
    annualAmount: string;
    payFrequency?: string;
    taxable: boolean;
  }>;
};

const money = (value: string | number | null | undefined, currency = "INR") => {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString(currency === "INR" ? "en-IN" : undefined, { maximumFractionDigits: 0 });
};

const getCurrencySymbol = (currencyCode: string) => {
  const code = (currencyCode || "INR").trim().toUpperCase();
  if (code === "INR") return "₹";
  if (code === "USD") return "$";
  if (code === "EUR") return "€";
  if (code === "GBP") return "£";
  try {
    const formatter = new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: code,
      currencyDisplay: "narrowSymbol",
    });
    return formatter.formatToParts(0).find((p) => p.type === "currency")?.value || code;
  } catch {
    return code;
  }
};

const formatDisplayDate = (dateStr: string) => formatDmy(dateStr);

const capitalize = (text: string) =>
  text ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : "";

export default function OrgMyCompensationPage() {
  const { showError } = useAppSnackbar();
  const [data, setData] = useState<Compensation | null | undefined>(undefined);
  const [history, setHistory] = useState<Compensation[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const [compRes, histRes] = await Promise.all([
          api<{ success: true; data: Compensation | null }>("/api/org/me/compensation"),
          api<{ success: true; data: Compensation[] }>("/api/org/me/compensation/history").catch(
            () => ({ success: true as const, data: [] as Compensation[] }),
          ),
        ]);
        setData(compRes.data);
        setHistory(histRes.data);
      } catch (err) {
        showError(err instanceof Error ? err.message : "Could not load compensation.");
        setData(null);
      }
    })();
  }, [showError]);

  useEffect(() => {
    if (!showHistory) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowHistory(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showHistory]);

  const loadHistory = async () => {
    try {
      const res = await api<{ success: true; data: Compensation[] }>(
        "/api/org/me/compensation/history",
      );
      setHistory(res.data);
      setShowHistory(true);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load history.");
    }
  };

  if (data === undefined) {
    return (
      <div className="page-loading">
        <LoadingMark />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mycomp-page">
        <header className="page-header mycomp-header">
          <div>
            <h1 className="mycomp-page-title">My Compensation</h1>
          </div>
        </header>
        <div className="structure-empty">
          <Wallet size={28} />
          <h3>Your current CTC and salary breakdown.</h3>
          <p>Your salary details will show up here once Operations has assigned your CTC.</p>
        </div>
      </div>
    );
  }

  const groups = ["earning", "employer_contribution", "deduction"] as const;
  const lines = data.lines ?? [];
  const breakdownRows = groups.flatMap((type) =>
    lines
      .filter((line) => line.componentType === type)
      .map((line, index) => ({ type, line, index })),
  );
  const sym = getCurrencySymbol(data.currency);
  const totals = breakupTotals(lines);
  const monthlyGross = totals ? totals.monthly.earnings : null;
  const previousHistory = (history ?? []).filter(
    (row) => row.id !== data.id && row.status.trim().toLowerCase() !== "current",
  );
  const monthlyAmount = (annual: string, frequency?: string) => {
    const amount = Number(annual);
    if (!Number.isFinite(amount)) return "—";
    if (frequency && frequency !== "monthly") return formatPayout(annual, frequency, data.currency);
    return `${sym}${money(Math.round(amount / 12), data.currency)}`;
  };

  return (
    <div className="mycomp-page">
      <header className="page-header mycomp-header">
        <div>
          <h1 className="mycomp-page-title">My Compensation</h1>
        </div>
        {previousHistory.length > 0 ? (
          <div className="page-header-actions">
            <button
              type="button"
              className="mycomp-btn-history"
              onClick={() => {
                setExpandedHistoryId(null);
                if (history) setShowHistory(true);
                else void loadHistory();
              }}
            >
              <History size={15} aria-hidden />
              <span>View History</span>
            </button>
          </div>
        ) : null}
      </header>

      <section className="mycomp-stat-grid" aria-label="Compensation summary">
        <article className="mycomp-stat-card">
          <span className="mycomp-stat-icon tone-blue" aria-hidden>
            <Wallet size={18} />
          </span>
          <span className="mycomp-summary-label">Current annual CTC</span>
          <strong>{money(data.annualCtc, data.currency)}</strong>
          <span className="mycomp-summary-period">Per annum</span>
        </article>
        <article className="mycomp-stat-card">
          <span className="mycomp-stat-icon tone-green" aria-hidden>
            <FileText size={18} />
          </span>
          <span className="mycomp-summary-label">Monthly gross salary</span>
          <strong>
            {monthlyGross !== null ? money(Math.round(monthlyGross), data.currency) : "—"}
          </strong>
          <span className="mycomp-summary-period">Before deductions</span>
        </article>
        <article className="mycomp-stat-card">
          <span className="mycomp-stat-icon tone-violet" aria-hidden>
            <Calendar size={18} />
          </span>
          <span className="mycomp-summary-label">Effective date</span>
          <strong>{formatDisplayDate(data.effectiveFrom)}</strong>
          {data.templateName ? (
            <span className="mycomp-summary-period">{data.templateName}</span>
          ) : null}
        </article>
      </section>

      <section className="mycomp-breakdown-card">
        <div className="mycomp-breakdown-header">
          <h3 className="mycomp-breakdown-title">Salary structure breakdown</h3>
        </div>
        {lines.length ? (
          <PagedTable
            items={breakdownRows}
            resetKey={data.id}
            itemLabel="components"
            className="mycomp-table-wrap"
          >
            {(rows) => (
              <table className="mycomp-table">
                <thead>
                  <tr>
                    <th className="mycomp-th-component">Component</th>
                    <th className="mycomp-th-annual">Annual amount</th>
                    <th className="mycomp-th-monthly">Monthly amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ type, line, index }) => (
                    <tr key={`${type}-${index}`}>
                      <td className="mycomp-td-component">{line.componentName}</td>
                      <td className="mycomp-td-amount">
                        {sym}
                        {money(line.annualAmount, data.currency)}
                      </td>
                      <td className="mycomp-td-monthly">
                        {monthlyAmount(line.annualAmount, line.payFrequency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
        ) : (
          <p className="mycomp-summary-period">No salary components are assigned yet.</p>
        )}
      </section>

      {/* History Modal */}
      {showHistory ? (
        <div
          className="salary-modal-overlay mycomp-history-overlay"
          role="presentation"
          onClick={() => setShowHistory(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setShowHistory(false);
          }}
          tabIndex={-1}
        >
          <div
            className="salary-modal-dialog mycomp-history-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mycomp-history-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mycomp-modal-head">
              <h2 id="mycomp-history-title">Compensation history</h2>
              <button
                type="button"
                className="mycomp-modal-close"
                onClick={() => setShowHistory(false)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {!history ? (
              <div className="mycomp-modal-loading">
                <LoadingMark />
              </div>
            ) : previousHistory.length === 0 ? (
              <p className="mycomp-modal-empty">No previous compensation records are available.</p>
            ) : (
              <PagedTable
                items={previousHistory}
                resetKey={previousHistory.length}
                itemLabel="records"
                className="mycomp-table-wrap mycomp-modal-table-wrap"
              >
                {(rows) => (
                  <table className="mycomp-table">
                    <thead>
                      <tr>
                        <th className="mycomp-th-status" scope="col">
                          Status
                        </th>
                        <th className="mycomp-th-ctc" scope="col">
                          CTC
                        </th>
                        <th className="mycomp-th-effective" scope="col">
                          From
                        </th>
                        <th className="mycomp-th-tmpl" scope="col">
                          Template
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => {
                        const expanded = expandedHistoryId === row.id;
                        const breakdownId = `mycomp-history-breakdown-${row.id}`;
                        return (
                          <Fragment key={row.id}>
                            <tr className="mycomp-history-record">
                              <td>
                                <span
                                  className={`salary-status-badge ${
                                    row.status.toLowerCase() === "current"
                                      ? "is-active"
                                      : "is-inactive"
                                  }`}
                                >
                                  <span className="salary-status-dot" />
                                  {capitalize(row.status)}
                                </span>
                              </td>
                              <td>
                                <div className="mycomp-ctc-display">
                                  <span className="mycomp-ctc-main">
                                    {row.currency} {money(row.annualCtc, row.currency)}
                                    <span className="mycomp-ctc-freq"> / yr</span>
                                  </span>
                                </div>
                              </td>
                              <td className="mycomp-td-date">
                                {formatDisplayDate(row.effectiveFrom)}
                              </td>
                              <td>
                                <span className="mycomp-template-badge">
                                  <Layers size={13} aria-hidden />
                                  {row.templateName}
                                </span>
                                {row.lines?.length ? (
                                  <button
                                    type="button"
                                    className="mycomp-breakdown-toggle"
                                    aria-expanded={expanded}
                                    aria-controls={expanded ? breakdownId : undefined}
                                    onClick={() => setExpandedHistoryId(expanded ? null : row.id)}
                                  >
                                    <ChevronDown size={14} aria-hidden />
                                    {expanded ? "Hide breakdown" : "View breakdown"}
                                  </button>
                                ) : null}
                              </td>
                            </tr>
                            {expanded && row.lines?.length ? (
                              <tr id={breakdownId} className="mycomp-history-detail">
                                <td colSpan={4}>
                                  <ul className="mycomp-history-breakdown">
                                    {row.lines.map((line, index) => (
                                      <li key={`${line.componentName}-${index}`}>
                                        <span>
                                          <strong>{line.componentName}</strong>
                                          <small>
                                            {capitalize(line.componentType.replace(/_/g, " "))}
                                          </small>
                                        </span>
                                        <strong>
                                          {row.currency} {money(line.annualAmount, row.currency)} /
                                          yr
                                        </strong>
                                      </li>
                                    ))}
                                  </ul>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </PagedTable>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
