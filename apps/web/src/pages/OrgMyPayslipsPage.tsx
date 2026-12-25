import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  Calendar,
  ChevronRight,
  Download,
  FileText,
  RefreshCw,
  X,
} from "lucide-react";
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
import CompactTableDetails from "../ui/CompactTableDetails";
import LoadingMark from "../ui/LoadingMark";
import MyForm16Panel from "../ui/MyForm16Panel";
import OldPayslipsPanel, { type OldPayslipRow } from "../ui/OldPayslipsPanel";
import PagedTable from "../ui/PagedTable";
import PayslipView, { PayslipDrawerHeader } from "../ui/PayslipView";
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
  const [oldPayslips, setOldPayslips] = useState<OldPayslipRow[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [slip, setSlip] = useState<PayslipDetail | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [rangeModalOpen, setRangeModalOpen] = useState(false);
  const now = new Date();
  const currentMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const startOfYearStr = `${now.getFullYear()}-01`;
  const [fromMonth, setFromMonth] = useState(startOfYearStr);
  const [toMonth, setToMonth] = useState(currentMonthStr);
  const [rangeDownloading, setRangeDownloading] = useState(false);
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
    let cancelled = false;
    api<{ success: true; data: { payslips: OldPayslipRow[] } }>("/api/org/me/payslips/imported")
      .then((res) => {
        if (!cancelled) setOldPayslips(res.data.payslips);
      })
      .catch(() => {
        if (!cancelled) setOldPayslips([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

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

  const downloadYear = async () => {
    if (!year || downloading) return;
    if (data?.payslips.length === 1) {
      await download(data.payslips[0].id);
      return;
    }
    setDownloading("year");
    try {
      await downloadFromApi(
        `/api/org/me/payslips/bulk-download?year=${year}`,
        `my_payslips_${year}.zip`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslips.");
    } finally {
      setDownloading(null);
    }
  };

  const downloadCustomRange = async () => {
    if (!fromMonth || !toMonth) {
      showError("Please select both 'From' and 'To' months.");
      return;
    }
    if (fromMonth > toMonth) {
      showError("'From' month cannot be later than 'To' month.");
      return;
    }
    setRangeDownloading(true);
    try {
      await downloadFromApi(
        `/api/org/me/payslips/bulk-download?from=${fromMonth}&to=${toMonth}`,
        `my_payslips_${fromMonth}_to_${toMonth}.zip`,
      );
      setRangeModalOpen(false);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslips.");
    } finally {
      setRangeDownloading(false);
    }
  };

  const requestedTab = searchParams.get("tab");
  const tab =
    requestedTab === "form16"
      ? "form16"
      : requestedTab === "old" && oldPayslips.length > 0
        ? "old"
        : "payslips";
  const setTab = (next: "payslips" | "old" | "form16") => {
    const params = new URLSearchParams(searchParams);
    params.delete("fy");
    params.delete("payslip");
    if (next === "payslips") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params);
  };
  const tabs = (
    <div className="people-tabs-row" role="tablist" aria-label="Pay documents">
      <button
        type="button"
        role="tab"
        aria-selected={tab === "payslips"}
        className={`people-tab-pill${tab === "payslips" ? " is-active" : ""}`}
        onClick={() => setTab("payslips")}
      >
        Payslips
      </button>
      {oldPayslips.length > 0 ? (
        <button
          type="button"
          role="tab"
          aria-selected={tab === "old"}
          className={`people-tab-pill${tab === "old" ? " is-active" : ""}`}
          onClick={() => setTab("old")}
        >
          Old payslips
        </button>
      ) : null}
      <button
        type="button"
        role="tab"
        aria-selected={tab === "form16"}
        className={`people-tab-pill${tab === "form16" ? " is-active" : ""}`}
        onClick={() => setTab("form16")}
      >
        Form 130
      </button>
    </div>
  );

  if (tab === "form16") {
    return (
      <div className="payrun-page">
        <header className="payrun-header">
          <div>
            <h1>My Payslips</h1>
          </div>
        </header>
        {tabs}
        <MyForm16Panel focusYear={searchParams.get("fy")} />
      </div>
    );
  }

  if (tab === "old") {
    return (
      <div className="payrun-page">
        <header className="payrun-header">
          <div>
            <h1>My Payslips</h1>
          </div>
        </header>
        {tabs}
        <OldPayslipsPanel
          payslips={oldPayslips}
          pdfPath={(id) => `/api/org/me/payslips/imported/${id}/pdf`}
        />
      </div>
    );
  }

  if (!data) {
    return loadError ? (
      <div className="payrun-page">
        {tabs}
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

  const hasPayslips = data.payslips.length > 0;

  return (
    <div className="payrun-page">
      <header className="payrun-header">
        <div>
          <h1>My Payslips</h1>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          {data.years.length > 1 ? (
            <div className="payrun-year">
              <Select
                value={year ? String(year) : ""}
                onChange={(value) => void load(Number(value))}
                options={data.years.map((value) => ({
                  value: String(value),
                  label: String(value),
                }))}
                aria-label="Year"
                compact
              />
            </div>
          ) : null}
          {hasPayslips ? (
            <>
              <Button
                variant="ghost"
                onClick={() => void downloadYear()}
                disabled={downloading !== null}
                title={`Download all payslips for ${year}`}
              >
                <Download size={15} aria-hidden />{" "}
                {downloading === "year" ? "Downloading…" : `Download all (${year})`}
              </Button>
              <Button
                variant="ghost"
                onClick={() => setRangeModalOpen(true)}
                disabled={downloading !== null}
              >
                <Calendar size={15} aria-hidden /> Custom range
              </Button>
            </>
          ) : null}
        </div>
      </header>

      {tabs}

      {!hasPayslips ? (
        <div className="payrun-empty">
          <FileText size={30} aria-hidden />
          <h3>No payslips yet</h3>
          <p>When payroll publishes your payslip, you can view and download it here.</p>
        </div>
      ) : (
        <PagedTable
          items={data.payslips}
          resetKey={year ?? data.payslips.length}
          itemLabel="payslips"
          className="payrun-table-wrap my-payslips-table-wrap"
        >
          {(rows) => (
            <table className="payrun-table data-table my-payslips-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th className="num my-payslips-detail">Paid days</th>
                  <th className="num my-payslips-detail">Gross earnings</th>
                  <th className="num my-payslips-detail">Deductions</th>
                  <th className="num">Net pay</th>
                  <th className="my-payslips-detail">Published</th>
                  <th className="my-payslips-actions" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const paidDays = `${formatDays(row.paidDays)} / ${row.daysInPeriod}`;
                  const grossEarnings = formatMoney(row.grossEarnings, row.currency);
                  const deductions = formatMoney(row.totalDeductions, row.currency);
                  const published = formatShortDate(row.publishedAt);
                  return (
                    <tr key={row.id} className="is-clickable" onClick={() => setOpen(row.id)}>
                      <td>
                        <strong className="payrun-strong">{row.period.label}</strong>
                        <CompactTableDetails
                          items={[
                            { label: "Paid days", value: paidDays },
                            { label: "Gross earnings", value: grossEarnings },
                            { label: "Deductions", value: deductions },
                            { label: "Published", value: published },
                          ]}
                        />
                      </td>
                      <td className="num my-payslips-detail">{paidDays}</td>
                      <td className="num my-payslips-detail">{grossEarnings}</td>
                      <td className="num my-payslips-detail">{deductions}</td>
                      <td className="num payrun-strong">{formatMoney(row.netPay, row.currency)}</td>
                      <td className="my-payslips-detail">{published}</td>
                      <td
                        className="my-payslips-actions"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <span className="my-payslips-action-buttons">
                          <button
                            type="button"
                            className="payrun-icon-btn"
                            onClick={() => void download(row.id)}
                            disabled={downloading === row.id}
                            aria-label={`Download ${row.period.label} payslip`}
                            title="Download PDF"
                          >
                            <Download size={18} aria-hidden />
                          </button>
                          <button
                            type="button"
                            className="payrun-icon-btn"
                            onClick={() => setOpen(row.id)}
                            disabled={openingId === row.id}
                            aria-label={`Open ${row.period.label} payslip`}
                            title="Open payslip"
                          >
                            {openingId === row.id ? (
                              <span className="payrun-spinner" aria-label="Opening" />
                            ) : (
                              <ChevronRight size={18} aria-hidden />
                            )}
                          </button>
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}

      {slip
        ? createPortal(
            <div className="payrun-drawer-overlay" onClick={() => setOpen(null)}>
              <aside
                className="payrun-drawer is-payslip-sheet"
                role="dialog"
                aria-modal="true"
                aria-label={`${slip.documentTitle} for ${slip.period.label}`}
                onClick={(event) => event.stopPropagation()}
              >
                <PayslipDrawerHeader
                  slip={slip}
                  onDownload={() => void download(slip.id)}
                  downloading={downloading === slip.id}
                  onClose={() => setOpen(null)}
                />
                <div className="payrun-drawer-body">
                  <PayslipView slip={slip} onClose={() => setOpen(null)} />
                </div>
              </aside>
            </div>,
            document.body,
          )
        : null}

      {hasPayslips && rangeModalOpen
        ? createPortal(
            <div className="payrun-drawer-overlay" onClick={() => setRangeModalOpen(false)}>
              <div
                className="bulk-onboard-card"
                style={{
                  maxWidth: 440,
                  margin: "auto",
                  position: "relative",
                  background: "var(--bg-surface, #ffffff)",
                  padding: "24px",
                  borderRadius: "12px",
                  boxShadow: "0 20px 25px -5px rgba(0,0,0,0.1), 0 8px 10px -6px rgba(0,0,0,0.1)",
                }}
                role="dialog"
                aria-modal="true"
                aria-label="Download payslips for custom range"
                onClick={(e) => e.stopPropagation()}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 12,
                  }}
                >
                  <h3 style={{ margin: 0, fontSize: "1.1rem" }}>
                    Download Payslips (Custom Range)
                  </h3>
                  <button
                    type="button"
                    className="payrun-icon-btn"
                    onClick={() => setRangeModalOpen(false)}
                    aria-label="Close"
                  >
                    <X size={18} />
                  </button>
                </div>
                <p style={{ color: "#64748b", fontSize: "0.875rem", marginBottom: 16 }}>
                  Select a month range to download all published payslips in that period as a ZIP
                  file.
                </p>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: 12,
                    marginBottom: 20,
                  }}
                >
                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      fontSize: "0.875rem",
                      fontWeight: 500,
                    }}
                  >
                    From Month
                    <input
                      type="month"
                      value={fromMonth}
                      onChange={(e) => setFromMonth(e.target.value)}
                      style={{
                        padding: "8px 10px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>
                  <label
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: 6,
                      fontSize: "0.875rem",
                      fontWeight: 500,
                    }}
                  >
                    To Month
                    <input
                      type="month"
                      value={toMonth}
                      onChange={(e) => setToMonth(e.target.value)}
                      style={{
                        padding: "8px 10px",
                        borderRadius: 6,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                  </label>
                </div>
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                  <Button
                    variant="ghost"
                    onClick={() => setRangeModalOpen(false)}
                    disabled={rangeDownloading}
                  >
                    Cancel
                  </Button>
                  <Button
                    onClick={() => void downloadCustomRange()}
                    disabled={rangeDownloading || !fromMonth || !toMonth}
                  >
                    <Download size={15} aria-hidden />{" "}
                    {rangeDownloading ? "Downloading…" : "Download ZIP"}
                  </Button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
