import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import { AlertTriangle, ChevronRight, Download, FileText, RefreshCw, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  downloadFromApi,
  formatDays,
  formatMoney,
  formatShortDate,
  type PayslipDetail,
  type PayslipSummary,
} from "../lib/payroll";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import PayslipView from "../ui/PayslipView";
import Select from "../ui/Select";

type MyPayslip = PayslipSummary & { period: { year: number; month: number; label: string } };

type ListResponse = {
  success: true;
  data: { years: number[]; year: number | null; payslips: MyPayslip[] };
};

export default function OrgMyPayslipsPage() {
  const { showError } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const openId = searchParams.get("payslip");
  const [data, setData] = useState<ListResponse["data"] | null>(null);
  const [year, setYear] = useState<number | null>(null);
  const [slip, setSlip] = useState<PayslipDetail | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const ticket = useRef(0);

  const load = useCallback(
    async (target: number | null) => {
      try {
        const res = await api<ListResponse>(
          `/api/org/me/payslips${target ? `?year=${target}` : ""}`,
        );
        setData(res.data);
        setYear(res.data.year);
        setLoadError(null);
      } catch (err) {
        const message = err instanceof Error ? err.message : "Could not load payslips.";
        showError(message);
        setLoadError(message);
      }
    },
    [showError],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  useEffect(() => {
    if (!openId) {
      ticket.current += 1;
      setSlip(null);
      return;
    }
    const current = ++ticket.current;
    setOpeningId(openId);
    api<{ success: true; data: PayslipDetail }>(`/api/org/me/payslips/${openId}`)
      .then((res) => {
        if (current === ticket.current) setSlip(res.data);
      })
      .catch((err) => {
        if (current !== ticket.current) return;
        showError(err instanceof Error ? err.message : "Could not open payslip.");
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.delete("payslip");
            return next;
          },
          { replace: true },
        );
      })
      .finally(() => {
        if (current === ticket.current) setOpeningId(null);
      });
  }, [openId, setSearchParams, showError]);

  const setOpen = (id: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (id) next.set("payslip", id);
    else next.delete("payslip");
    setSearchParams(next);
  };

  const download = async (id: string) => {
    if (downloading) return;
    setDownloading(id);
    try {
      await downloadFromApi(`/api/org/me/payslips/${id}/pdf`, "payslip.pdf");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslip.");
    } finally {
      setDownloading(null);
    }
  };

  if (!data) {
    return loadError ? (
      <div className="payrun-page">
        <div className="payrun-empty">
          <AlertTriangle size={28} aria-hidden />
          <h3>Payslips could not be loaded</h3>
          <p>{loadError}</p>
          <Button variant="ghost" onClick={() => void load(null)}>
            <RefreshCw size={15} aria-hidden /> Try again
          </Button>
        </div>
      </div>
    ) : (
      <LoadingMark label="Loading payslips" />
    );
  }

  return (
    <div className="payrun-page">
      <header className="payrun-header">
        <div>
          <h1>My Payslips</h1>
        </div>
        {data.years.length > 1 ? (
          <div className="payrun-year">
            <Select
              value={year ? String(year) : ""}
              onChange={(value) => void load(Number(value))}
              options={data.years.map((value) => ({ value: String(value), label: String(value) }))}
              aria-label="Year"
              compact
            />
          </div>
        ) : null}
      </header>

      {data.payslips.length === 0 ? (
        <div className="payrun-empty">
          <FileText size={30} aria-hidden />
          <h3>No payslips yet</h3>
          <p>When payroll publishes your payslip, you can view and download it here.</p>
        </div>
      ) : (
        <div className="payrun-table-wrap">
          <table className="payrun-table data-table">
            <thead>
              <tr>
                <th>Month</th>
                <th className="num">Paid days</th>
                <th className="num">Gross earnings</th>
                <th className="num">Deductions</th>
                <th className="num">Net pay</th>
                <th className="payrun-col-published">Published</th>
                <th className="payrun-col-actions" aria-label="Actions" />
                <th className="payrun-col-chevron" aria-label="Open payslip" />
              </tr>
            </thead>
            <tbody>
              {data.payslips.map((row) => (
                <tr key={row.id} className="is-clickable" onClick={() => setOpen(row.id)}>
                  <td className="payrun-strong">{row.period.label}</td>
                  <td className="num">
                    {formatDays(row.paidDays)}
                    <span className="payrun-of"> / {row.daysInPeriod}</span>
                  </td>
                  <td className="num">{formatMoney(row.grossEarnings, row.currency)}</td>
                  <td className="num">{formatMoney(row.totalDeductions, row.currency)}</td>
                  <td className="num payrun-strong">{formatMoney(row.netPay, row.currency)}</td>
                  <td className="payrun-col-published">{formatShortDate(row.publishedAt)}</td>
                  <td
                    className="payrun-col-actions payrun-row-actions"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="payrun-icon-btn"
                      onClick={() => void download(row.id)}
                      disabled={downloading === row.id}
                      aria-label={`Download ${row.period.label} payslip`}
                      title="Download PDF"
                    >
                      <Download size={16} />
                    </button>
                  </td>
                  <td className="payrun-col-chevron payrun-chevron">
                    {openingId === row.id ? (
                      <span className="payrun-spinner" aria-label="Opening" />
                    ) : (
                      <ChevronRight size={16} aria-hidden />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {slip
        ? createPortal(
            <div className="payrun-drawer-overlay" onClick={() => setOpen(null)}>
              <aside
                className="payrun-drawer"
                role="dialog"
                aria-modal="true"
                aria-label={`Payslip for ${slip.period.label}`}
                onClick={(event) => event.stopPropagation()}
              >
                <header className="payrun-drawer-head">
                  <div>
                    <strong>Payslip</strong>
                    <span>{slip.period.label}</span>
                  </div>
                  <div className="payrun-drawer-actions">
                    <Button
                      onClick={() => void download(slip.id)}
                      disabled={downloading === slip.id}
                    >
                      <Download size={15} aria-hidden /> Download PDF
                    </Button>
                    <button
                      type="button"
                      className="payrun-icon-btn"
                      onClick={() => setOpen(null)}
                      aria-label="Close"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </header>
                <div className="payrun-drawer-body">
                  <PayslipView slip={slip} />
                </div>
              </aside>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
