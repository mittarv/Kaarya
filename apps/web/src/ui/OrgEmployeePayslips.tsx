import { useCallback, useEffect, useState } from "react";
import { AlertCircle, Download, FileText, RefreshCw } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { downloadFromApi, formatMoney, STATUS_LABEL, type PayslipStatus } from "../lib/payroll";
import Button from "./Button";
import LoadingMark from "./LoadingMark";
import PagedTable from "./PagedTable";

type Props = {
  membershipId: string;
  employeeNumber?: string | null;
  employeeName: string;
};

type EmployeePayslipRow = {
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

export default function OrgEmployeePayslips({ membershipId, employeeNumber }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [payslips, setPayslips] = useState<EmployeePayslipRow[]>([]);
  const [downloading, setDownloading] = useState<string | null>(null);

  const now = new Date();
  const defaultCurrentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const defaultStartOfYear = `${now.getFullYear()}-01`;
  const [fromMonth, setFromMonth] = useState(defaultStartOfYear);
  const [toMonth, setToMonth] = useState(defaultCurrentMonth);

  const loadPayslips = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{
        success: true;
        data: { years: number[]; payslips: EmployeePayslipRow[] };
      }>(`/api/org/payroll/employees/${membershipId}/payslips`);
      setPayslips(res.data.payslips);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load employee payslips.");
    } finally {
      setLoading(false);
    }
  }, [membershipId]);

  useEffect(() => {
    void loadPayslips();
  }, [loadPayslips]);

  const downloadSingle = async (slip: EmployeePayslipRow) => {
    if (downloading) return;
    setDownloading(slip.id);
    try {
      const code = employeeNumber || "EMP";
      const monthStr = String(slip.period.month).padStart(2, "0");
      await downloadFromApi(
        `/api/org/payroll/runs/${slip.runId}/payslips/${slip.id}/pdf`,
        `${code}_${slip.period.year}-${monthStr}.pdf`,
      );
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

  if (loading) {
    return <LoadingMark label="Loading payslips" />;
  }

  if (error) {
    return (
      <div className="payrun-empty" style={{ padding: "32px", textAlign: "center" }}>
        <AlertCircle size={24} style={{ color: "var(--danger, #ef4444)", margin: "0 auto 8px" }} />
        <p>{error}</p>
        <Button variant="ghost" onClick={() => void loadPayslips()}>
          <RefreshCw size={14} /> Retry
        </Button>
      </div>
    );
  }

  return (
    <div className="employee-payslips-view" style={{ padding: "8px 0" }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "12px",
          marginBottom: "16px",
          padding: "16px",
          borderRadius: "8px",
          backgroundColor: "var(--bg-subtle, #f8fafc)",
          border: "1px solid var(--line, #e2e8f0)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              fontSize: "0.875rem",
              fontWeight: 500,
            }}
          >
            <span>From:</span>
            <input
              type="month"
              value={fromMonth}
              onChange={(e) => setFromMonth(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid var(--line, #cbd5e1)",
                fontSize: "0.875rem",
              }}
            />
          </label>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "6px",
              fontSize: "0.875rem",
              fontWeight: 500,
            }}
          >
            <span>To:</span>
            <input
              type="month"
              value={toMonth}
              onChange={(e) => setToMonth(e.target.value)}
              style={{
                padding: "6px 10px",
                borderRadius: "6px",
                border: "1px solid var(--line, #cbd5e1)",
                fontSize: "0.875rem",
              }}
            />
          </label>
        </div>
        <Button
          onClick={() => void downloadZip()}
          disabled={downloading === "bulk" || payslips.length === 0}
        >
          <Download size={15} aria-hidden />{" "}
          {downloading === "bulk" ? "Downloading…" : "Download payslips (ZIP)"}
        </Button>
      </div>

      {payslips.length === 0 ? (
        <div className="payrun-empty" style={{ padding: "40px", textAlign: "center" }}>
          <FileText size={32} style={{ color: "#94a3b8", margin: "0 auto 8px" }} />
          <h3>No payslips available</h3>
          <p style={{ color: "#64748b", fontSize: "0.875rem" }}>
            This employee does not have any finalized or published payslips yet.
          </p>
        </div>
      ) : (
        <PagedTable
          items={payslips}
          resetKey={payslips.length}
          itemLabel="payslips"
          className="payrun-table-wrap"
        >
          {(rows) => (
            <table className="payrun-table data-table">
              <thead>
                <tr>
                  <th>Period</th>
                  <th>Status</th>
                  <th className="num">Gross earnings</th>
                  <th className="num">Deductions</th>
                  <th className="num">Net pay</th>
                  <th aria-label="Action" />
                </tr>
              </thead>
              <tbody>
                {rows.map((slip) => (
                  <tr key={slip.id}>
                    <td className="payrun-strong">{slip.period.label}</td>
                    <td>
                      <span className={`payrun-status is-${slip.status}`}>
                        {STATUS_LABEL[slip.status]}
                      </span>
                    </td>
                    <td className="num">{formatMoney(slip.grossEarnings, slip.currency)}</td>
                    <td className="num">{formatMoney(slip.totalDeductions, slip.currency)}</td>
                    <td className="num payrun-strong">{formatMoney(slip.netPay, slip.currency)}</td>
                    <td style={{ textAlign: "right" }}>
                      <Button
                        variant="ghost"
                        onClick={() => void downloadSingle(slip)}
                        disabled={downloading === slip.id}
                        title={`Download PDF for ${slip.period.label}`}
                      >
                        <Download size={14} aria-hidden /> PDF
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}
    </div>
  );
}
