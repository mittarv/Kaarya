import { useEffect, useState } from "react";
import { Calendar, History, Layers, Wallet, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import LoadingMark from "../ui/LoadingMark";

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
    taxable: boolean;
  }>;
};

const money = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === "") return "—";
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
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

/** Display-only monthly helper; annual CTC remains the stored source of truth. */
const monthlyFromAnnual = (value: string | number | null | undefined) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n / 12;
};

const formatDisplayDate = (dateStr: string) => {
  if (!dateStr) return "—";
  try {
    const d = new Date(dateStr.includes("T") ? dateStr : `${dateStr}T00:00:00`);
    if (isNaN(d.getTime())) return dateStr;
    return d.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
};

const groupLabel = (type: string) => {
  if (type === "earning") return "Earnings";
  if (type === "deduction") return "Deductions";
  if (type === "employer_contribution") return "Employer contributions";
  return type;
};

export default function OrgMyCompensationPage() {
  const { showError } = useAppSnackbar();
  const [data, setData] = useState<Compensation | null | undefined>(undefined);
  const [history, setHistory] = useState<Compensation[] | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await api<{ success: true; data: Compensation | null }>(
          "/api/org/me/compensation",
        );
        setData(res.data);
      } catch (err) {
        showError(err instanceof Error ? err.message : "Could not load compensation.");
        setData(null);
      }
    })();
  }, [showError]);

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
        <header className="page-header" style={{ marginBottom: 0 }}>
          <div>
            <h1 className="mycomp-page-title">Compensation</h1>
          </div>
        </header>
        <div className="structure-empty">
          <Wallet size={28} />
          <h3>Your current CTC and salary breakdown.</h3>
          <p>
            No compensation has been assigned yet. When Operations assigns your CTC, it will appear
            here.
          </p>
        </div>
      </div>
    );
  }

  const groups = ["earning", "employer_contribution", "deduction"] as const;
  const lines = data.lines ?? [];
  const sym = getCurrencySymbol(data.currency);
  const monthlyGross = monthlyFromAnnual(data.annualCtc);

  return (
    <div className="mycomp-page">
      <header className="page-header" style={{ marginBottom: 0 }}>
        <div>
          <h1 className="mycomp-page-title">Compensation</h1>
        </div>
      </header>

      {/* Top Summary Card (Screenshot 1) */}
      <section className="mycomp-summary-card">
        <div className="mycomp-summary-metric">
          <span className="mycomp-summary-label">Current CTC</span>
          <div className="mycomp-summary-val-wrap">
            <span className="mycomp-summary-val">
              {sym}{money(data.annualCtc)}
            </span>
            <span className="mycomp-summary-period">per annum</span>
          </div>
        </div>

        <div className="mycomp-summary-divider" aria-hidden />

        <div className="mycomp-summary-metric">
          <span className="mycomp-summary-label">Monthly Gross</span>
          <div className="mycomp-summary-val-wrap">
            <span className="mycomp-summary-val">
              {sym}{monthlyGross !== null ? money(monthlyGross) : "—"}
            </span>
          </div>
        </div>

        <div className="mycomp-summary-date">
          <div className="mycomp-calendar-icon" aria-hidden>
            <Calendar size={20} />
          </div>
          <div className="mycomp-date-info">
            <span className="mycomp-summary-label">Effective From</span>
            <span className="mycomp-date-val">{formatDisplayDate(data.effectiveFrom)}</span>
            {data.templateName ? (
              <span className="mycomp-template-pill">{data.templateName}</span>
            ) : null}
          </div>
        </div>
      </section>

      {/* Breakdown Tables (Screenshot 1) */}
      {groups.map((type, groupIdx) => {
        const groupLines = lines.filter((line) => line.componentType === type);
        if (!groupLines.length) return null;
        return (
          <section key={type} className="mycomp-breakdown-card">
            <div className="mycomp-breakdown-header">
              <h3 className="mycomp-breakdown-title">{groupLabel(type)}</h3>
              {groupIdx === 0 && (
                <button
                  type="button"
                  className="mycomp-btn-history"
                  onClick={() => void loadHistory()}
                >
                  <History size={15} aria-hidden />
                  <span>View History</span>
                </button>
              )}
            </div>

            <div className="mycomp-table-wrap">
              <table className="mycomp-table">
                <thead>
                  <tr>
                    <th style={{ width: "28%" }}>Component</th>
                    <th style={{ width: "26%" }}>Annual amount</th>
                    <th style={{ width: "26%" }}>Monthly (helper)</th>
                    <th style={{ width: "20%" }}>Taxable</th>
                  </tr>
                </thead>
                <tbody>
                  {groupLines.map((line, index) => {
                    const monthlyVal = monthlyFromAnnual(line.annualAmount);
                    return (
                      <tr key={`${type}-${index}`}>
                        <td className="mycomp-td-component">{line.componentName}</td>
                        <td className="mycomp-td-amount">
                          {data.currency} {money(line.annualAmount)}
                        </td>
                        <td className="mycomp-td-monthly">
                          {data.currency}{" "}
                          {monthlyVal !== null ? money(monthlyVal) : money(line.annualAmount)}
                        </td>
                        <td>
                          <span className="mycomp-tax-badge">
                            {line.taxable ? "Yes" : "No"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      {/* History Modal (Screenshot 2) */}
      {showHistory ? (
        <div
          className="salary-modal-overlay"
          role="presentation"
          onClick={() => setShowHistory(false)}
        >
          <div
            className="salary-modal-dialog mycomp-history-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mycomp-modal-head">
              <h2>Compensation history</h2>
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
              <div style={{ padding: "2.5rem 1rem", display: "grid", placeItems: "center" }}>
                <LoadingMark />
              </div>
            ) : history.length === 0 ? (
              <p className="muted" style={{ padding: "2rem", textAlign: "center" }}>
                No compensation history recorded yet.
              </p>
            ) : (
              <div className="mycomp-table-wrap" style={{ margin: "1rem" }}>
                <table className="mycomp-table">
                  <thead>
                    <tr>
                      <th style={{ width: "18%" }}>Status</th>
                      <th style={{ width: "38%" }}>CTC</th>
                      <th style={{ width: "24%" }}>From</th>
                      <th style={{ width: "20%" }}>Template</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <span
                            className={`salary-status-badge ${
                              row.status.toLowerCase() === "current" ? "is-active" : "is-inactive"
                            }`}
                          >
                            <span className="salary-status-dot" />
                            {row.status.charAt(0).toUpperCase() + row.status.slice(1)}
                          </span>
                        </td>
                        <td>
                          <div className="salary-ctc-display">
                            <span className="salary-ctc-main">
                              {row.currency} {money(row.annualCtc)}
                              <span className="salary-ctc-freq"> / yr</span>
                            </span>
                            {monthlyFromAnnual(row.annualCtc) !== null && (
                              <span className="salary-ctc-sub">
                                ≈ {row.currency} {money(monthlyFromAnnual(row.annualCtc))} / mo
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="mycomp-td-date">
                          {formatDisplayDate(row.effectiveFrom)}
                        </td>
                        <td>
                          <span className="salary-template-badge">
                            <Layers size={13} aria-hidden />
                            {row.templateName}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
