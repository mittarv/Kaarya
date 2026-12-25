import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ChevronRight, Download, FileText, RefreshCw, RotateCcw } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  downloadFromApi,
  filterPayslipsByMonthRange,
  formatMoney,
  hasPayslipRangeChanged,
  STATUS_LABEL,
  type PayslipStatus,
  type UploadedPayslip,
} from "../lib/payroll";
import Button from "./Button";
import { isAbortError } from "./DocumentLoadError";
import FromEntityTag from "./FromEntityTag";
import LoadingMark from "./LoadingMark";
import PagedTable from "./PagedTable";
import PayslipPdfDrawer, { type PayslipPdf } from "./PayslipPdfDrawer";

type Props = {
  membershipId: string;
  employeeNumber?: string | null;
  employeeName: string;
};

type PayrollPayslipRow = {
  imported: false;
  fromEntity?: string | null;
  id: string;
  runId: string;
  status: PayslipStatus;
  currency: string;
  grossEarnings: number;
  totalDeductions: number;
  netPay: number;
  period: {
    year: number;
    month: number;
    label: string;
  };
};

type EmployeePayslipRow = PayrollPayslipRow | (UploadedPayslip & { imported: true });

export default function OrgEmployeePayslips({ membershipId, employeeNumber, employeeName }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payslips, setPayslips] = useState<EmployeePayslipRow[]>([]);
  const [preview, setPreview] = useState<PayslipPdf | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const now = new Date();
  const defaultCurrentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const defaultStartOfYear = `${now.getFullYear()}-01`;
  const [defaultRange, setDefaultRange] = useState({
    from: defaultStartOfYear,
    to: defaultCurrentMonth,
  });
  const [fromMonth, setFromMonth] = useState(defaultStartOfYear);
  const [toMonth, setToMonth] = useState(defaultCurrentMonth);
  const rangeEditedRef = useRef(false);

  const loadPayslips = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const res = await api<{
          success: true;
          data: { years: number[]; payslips: EmployeePayslipRow[] };
        }>(`/api/org/payroll/employees/${membershipId}/payslips`, { signal });
        if (signal?.aborted) return;
        const rows = res.data.payslips;
        setPayslips(rows);
        if (!rangeEditedRef.current && rows.length > 0) {
          const hasInDefaultRange = filterPayslipsByMonthRange(
            rows,
            defaultStartOfYear,
            defaultCurrentMonth,
          ).items.length;
          if (hasInDefaultRange === 0) {
            const sorted = [...rows].toSorted(
              (a, b) => a.period.year * 12 + a.period.month - (b.period.year * 12 + b.period.month),
            );
            const first = sorted[0]!;
            const last = sorted[sorted.length - 1]!;
            const nextDefault = {
              from: `${first.period.year}-${String(first.period.month).padStart(2, "0")}`,
              to: `${last.period.year}-${String(last.period.month).padStart(2, "0")}`,
            };
            setDefaultRange(nextDefault);
            setFromMonth(nextDefault.from);
            setToMonth(nextDefault.to);
          }
        }
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) return;
        setError(err instanceof Error ? err.message : "Could not load employee payslips.");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [defaultCurrentMonth, defaultStartOfYear, membershipId],
  );

  useEffect(() => {
    rangeEditedRef.current = false;
    setPreview(null);
    setDefaultRange({ from: defaultStartOfYear, to: defaultCurrentMonth });
    setFromMonth(defaultStartOfYear);
    setToMonth(defaultCurrentMonth);
    const controller = new AbortController();
    void loadPayslips(controller.signal);
    return () => controller.abort();
  }, [defaultCurrentMonth, defaultStartOfYear, loadPayslips]);

  const pdfFor = (slip: EmployeePayslipRow): PayslipPdf => ({
    path: `/api/org/payroll/employees/${membershipId}/${slip.imported ? "imported-payslips" : "payslips"}/${slip.id}/pdf`,
    title: employeeName,
    period: slip.period.label,
    fileName: `${employeeNumber || "EMP"}_${slip.period.year}-${String(slip.period.month).padStart(2, "0")}.pdf`,
  });

  const downloadSingle = async (slip: EmployeePayslipRow) => {
    if (downloading) return;
    setDownloading(slip.id);
    try {
      const pdf = pdfFor(slip);
      await downloadFromApi(pdf.path, pdf.fileName);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslip.");
    } finally {
      setDownloading(null);
    }
  };

  const downloadZip = async () => {
    if (!fromMonth || !toMonth || downloading) return;
    if (fromMonth > toMonth) {
      showError("'From' month cannot be later than 'To' month.");
      return;
    }
    setDownloading("bulk");
    try {
      const code = employeeNumber || membershipId;
      await downloadFromApi(
        `/api/org/payroll/employees/${membershipId}/payslips/bulk-download?from=${fromMonth}&to=${toMonth}`,
        `payslips_${code}_${fromMonth}_to_${toMonth}.zip`,
      );
      showSuccess("Payslips ZIP downloaded.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslips.");
    } finally {
      setDownloading(null);
    }
  };

  const { items: filteredPayslips, invalidRange } = useMemo(
    () => filterPayslipsByMonthRange(payslips, fromMonth, toMonth),
    [payslips, fromMonth, toMonth],
  );

  const hasChangedRange = hasPayslipRangeChanged(fromMonth, toMonth, defaultRange);

  const resetFilters = () => {
    rangeEditedRef.current = false;
    setFromMonth(defaultRange.from);
    setToMonth(defaultRange.to);
  };

  if (loading) {
    return <LoadingMark label="Loading payslips" />;
  }

  if (error) {
    return (
      <div className="payrun-empty employee-payslips-empty">
        <AlertCircle size={24} className="employee-payslips-error-icon" />
        <p>{error}</p>
        <Button variant="ghost" onClick={() => void loadPayslips()}>
          <RefreshCw size={14} /> Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="employee-payslips-view">
      <div className="employee-payslips-toolbar">
        <div className="employee-payslips-filters">
          <label className="employee-payslips-field">
            <span>From:</span>
            <input
              type="month"
              className="employee-payslips-input"
              aria-label="From month"
              value={fromMonth}
              onChange={(e) => {
                rangeEditedRef.current = true;
                setFromMonth(e.target.value);
              }}
            />
          </label>
          <label className="employee-payslips-field">
            <span>To:</span>
            <input
              type="month"
              className="employee-payslips-input"
              aria-label="To month"
              value={toMonth}
              onChange={(e) => {
                rangeEditedRef.current = true;
                setToMonth(e.target.value);
              }}
            />
          </label>
          {hasChangedRange ? (
            <button
              type="button"
              className="mr-clear-btn"
              onClick={resetFilters}
              title="Reset filters"
            >
              <RotateCcw size={14} aria-hidden /> Reset filters
            </button>
          ) : null}
        </div>
        <Button
          className="employee-payslips-download-btn"
          onClick={() => void downloadZip()}
          disabled={
            downloading === "bulk" ||
            filteredPayslips.length === 0 ||
            !fromMonth ||
            !toMonth ||
            invalidRange
          }
        >
          <Download size={15} aria-hidden />{" "}
          {downloading === "bulk" ? "Downloading…" : "Download payslips (ZIP)"}
        </Button>
      </div>

      {filteredPayslips.length === 0 ? (
        <div className="payrun-empty employee-payslips-empty">
          <FileText size={32} className="employee-payslips-empty-icon" />
          <h3>{invalidRange ? "Invalid date range" : "No payslips available"}</h3>
          <p>
            {invalidRange
              ? "'From' month cannot be later than 'To' month."
              : payslips.length === 0
                ? "This employee does not have any payslips yet."
                : "No payslips match the selected From and To period."}
          </p>
        </div>
      ) : (
        <PagedTable
          items={filteredPayslips}
          resetKey={`${fromMonth}|${toMonth}|${filteredPayslips.length}`}
          itemLabel="payslips"
          className="payrun-table-wrap"
        >
          {(rows) => (
            <table className="payrun-table data-table employee-payslips-table">
              <colgroup>
                <col className="employee-payslips-col-period" />
                <col className="employee-payslips-col-status" />
                <col className="employee-payslips-col-gross" />
                <col className="employee-payslips-col-deductions" />
                <col className="employee-payslips-col-net" />
                <col className="employee-payslips-col-action" />
              </colgroup>
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Status</th>
                  <th className="num">Gross earnings</th>
                  <th className="num">Deductions</th>
                  <th className="num">Net pay</th>
                  <th className="employee-payslips-col-action" aria-label="Action" />
                </tr>
              </thead>
              <tbody>
                {rows.map((slip) => (
                  <tr
                    key={slip.id}
                    className="is-clickable"
                    onClick={() => setPreview(pdfFor(slip))}
                  >
                    <td className="payrun-strong">
                      {slip.period.label} <FromEntityTag name={slip.fromEntity} />
                    </td>
                    <td>
                      {slip.imported ? (
                        <span className="payrun-status is-finalized">Uploaded</span>
                      ) : (
                        <span className={`payrun-status is-${slip.status}`}>
                          {STATUS_LABEL[slip.status]}
                        </span>
                      )}
                    </td>
                    <td className="num">
                      {slip.imported ? "—" : formatMoney(slip.grossEarnings, slip.currency)}
                    </td>
                    <td className="num">
                      {slip.imported ? "—" : formatMoney(slip.totalDeductions, slip.currency)}
                    </td>
                    <td className="num payrun-strong">
                      {slip.imported ? "—" : formatMoney(slip.netPay, slip.currency)}
                    </td>
                    <td
                      className="employee-payslips-col-action"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <span className="my-payslips-action-buttons">
                        <button
                          type="button"
                          className="payrun-icon-btn"
                          onClick={() => void downloadSingle(slip)}
                          disabled={downloading === slip.id}
                          aria-label={`Download ${slip.period.label} payslip`}
                          title="Download PDF"
                        >
                          <Download size={18} aria-hidden />
                        </button>
                        <button
                          type="button"
                          className="payrun-icon-btn"
                          onClick={() => setPreview(pdfFor(slip))}
                          aria-label={`Open ${slip.period.label} payslip`}
                          title="Open payslip"
                        >
                          <ChevronRight size={18} aria-hidden />
                        </button>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}
      {preview ? <PayslipPdfDrawer pdf={preview} onClose={() => setPreview(null)} /> : null}
    </div>
  );
}
