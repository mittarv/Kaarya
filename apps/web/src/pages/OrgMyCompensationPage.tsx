import { useEffect, useState } from "react";
import { Wallet } from "lucide-react";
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

const money = (value: string) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return value;
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
};

/** Display-only monthly helper; annual CTC remains the stored source of truth. */
const monthlyFromAnnual = (value: string) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n / 12;
};

const formatCtc = (currency: string, annual: string) => {
  const monthly = monthlyFromAnnual(annual);
  if (monthly === null) return `${currency} ${money(annual)}`;
  return `${currency} ${money(annual)} / Year · ${currency} ${money(String(monthly))} / Month`;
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
      <div className="stack-lg">
        <header className="page-header">
          <div>
            <h1>Compensation</h1>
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

  return (
    <div className="stack-lg">
      <header className="page-header">
        <div>
          <h1>Compensation</h1>
          <p className="muted">Read-only view of your current CTC and structure.</p>
        </div>
      </header>

      <section className="stack">
        <div>
          <div className="muted">Current CTC</div>
          <h2>{formatCtc(data.currency, data.annualCtc)}</h2>
          <p className="muted">
            Effective from {data.effectiveFrom}
            {data.templateName ? ` · ${data.templateName}` : ""}
          </p>
        </div>

        {groups.map((type) => {
          const groupLines = lines.filter((line) => line.componentType === type);
          if (!groupLines.length) return null;
          return (
            <div key={type} className="stack-sm">
              <h3>{groupLabel(type)}</h3>
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Component</th>
                      <th>Annual amount</th>
                      <th>Monthly (helper)</th>
                      <th>Taxable</th>
                    </tr>
                  </thead>
                  <tbody>
                    {groupLines.map((line, index) => (
                      <tr key={`${type}-${index}`}>
                        <td>{line.componentName}</td>
                        <td>
                          {data.currency} {money(line.annualAmount)}
                        </td>
                        <td>
                          {data.currency}{" "}
                          {money(String(monthlyFromAnnual(line.annualAmount) ?? line.annualAmount))}
                        </td>
                        <td>{line.taxable ? "Yes" : "No"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}

        <div>
          <button type="button" className="text-btn" onClick={() => void loadHistory()}>
            View history
          </button>
        </div>
      </section>

      {showHistory ? (
        <div className="guide-overlay" role="presentation">
          <div className="guide-modal" role="dialog" aria-modal="true">
            <div className="guide-modal-head">
              <h2>Compensation history</h2>
              <button type="button" className="text-btn" onClick={() => setShowHistory(false)}>
                Close
              </button>
            </div>
            {!history ? (
              <LoadingMark />
            ) : history.length === 0 ? (
              <p className="muted">No history yet.</p>
            ) : (
              <div className="data-table-wrap">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Status</th>
                      <th>CTC</th>
                      <th>From</th>
                      <th>Template</th>
                    </tr>
                  </thead>
                  <tbody>
                    {history.map((row) => (
                      <tr key={row.id}>
                        <td>{row.status}</td>
                        <td>{formatCtc(row.currency, row.annualCtc)}</td>
                        <td>{row.effectiveFrom}</td>
                        <td>{row.templateName}</td>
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
