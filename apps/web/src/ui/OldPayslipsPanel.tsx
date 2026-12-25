import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, X } from "lucide-react";
import { getToken } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { readRequestOrganizationId } from "../lib/org-routes";
import { downloadFromApi } from "../lib/payroll";
import Button from "./Button";
import PagedTable from "./PagedTable";

export type OldPayslipRow = {
  id: string;
  source: string;
  fileName: string;
  fileSize: number;
  period: { year: number; month: number; label: string };
};

const authHeaders = () => {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const organizationId = readRequestOrganizationId();
  if (organizationId) headers.set("x-organization-id", organizationId);
  return headers;
};

const fetchPdfBlob = async (path: string) => {
  const res = await fetch(path, { headers: authHeaders(), cache: "no-store" });
  if (!res.ok) {
    let message = "Could not open the payslip.";
    try {
      const body = (await res.json()) as { message?: string };
      if (body.message) message = body.message;
    } catch {
      /* not JSON */
    }
    throw new Error(message);
  }
  return res.blob();
};

export default function OldPayslipsPanel({
  payslips,
  pdfPath,
}: {
  payslips: OldPayslipRow[];
  pdfPath: (id: string) => string;
}) {
  const { showError } = useAppSnackbar();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ row: OldPayslipRow; url: string } | null>(null);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview.url);
    };
  }, [preview]);

  const closePreview = () => {
    setPreview((current) => {
      if (current) URL.revokeObjectURL(current.url);
      return null;
    });
  };

  const download = async (row: OldPayslipRow) => {
    if (downloading) return;
    setDownloading(row.id);
    try {
      const month = String(row.period.month).padStart(2, "0");
      await downloadFromApi(pdfPath(row.id), `${row.period.year}-${month}.pdf`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslip.");
    } finally {
      setDownloading(null);
    }
  };

  const open = async (row: OldPayslipRow) => {
    if (openingId) return;
    setOpeningId(row.id);
    try {
      const blob = await fetchPdfBlob(`${pdfPath(row.id)}?inline=1`);
      const url = URL.createObjectURL(blob);
      setPreview((current) => {
        if (current) URL.revokeObjectURL(current.url);
        return { row, url };
      });
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not open payslip.");
    } finally {
      setOpeningId(null);
    }
  };

  if (payslips.length === 0) {
    return (
      <div className="payrun-empty">
        <FileText size={30} aria-hidden />
        <h3>No old payslips</h3>
        <p>Payslips imported from the previous payroll system will appear here.</p>
      </div>
    );
  }

  return (
    <>
      <PagedTable
        items={payslips}
        resetKey={payslips.length}
        itemLabel="old payslips"
        className="payrun-table-wrap"
      >
        {(rows) => (
          <table className="payrun-table data-table">
            <thead>
              <tr>
                <th>Month</th>
                <th>Source</th>
                <th className="payrun-col-actions" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="is-clickable" onClick={() => void open(row)}>
                  <td className="payrun-strong">{row.period.label}</td>
                  <td>{row.source === "razorpay" ? "Previous payroll" : row.source}</td>
                  <td
                    className="payrun-col-actions payrun-row-actions"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="payrun-icon-btn"
                      onClick={() => void download(row)}
                      disabled={downloading === row.id}
                      aria-label={`Download ${row.period.label} payslip`}
                      title="Download PDF"
                    >
                      <Download size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </PagedTable>

      {preview
        ? createPortal(
            <div className="payrun-drawer-overlay" onClick={closePreview}>
              <aside
                className="payrun-drawer is-payslip-sheet"
                role="dialog"
                aria-modal="true"
                aria-label={`Payslip for ${preview.row.period.label}`}
                onClick={(event) => event.stopPropagation()}
              >
                <header className="payrun-drawer-head">
                  <div>
                    <strong>Old payslip</strong>
                    <span>{preview.row.period.label}</span>
                  </div>
                  <div className="payrun-drawer-actions">
                    <Button
                      onClick={() => void download(preview.row)}
                      disabled={downloading === preview.row.id}
                    >
                      <Download size={15} aria-hidden /> Download PDF
                    </Button>
                    <button
                      type="button"
                      className="payrun-icon-btn"
                      onClick={closePreview}
                      aria-label="Close"
                    >
                      <X size={18} />
                    </button>
                  </div>
                </header>
                <div className="payrun-drawer-body old-payslip-preview">
                  <iframe title={`Payslip for ${preview.row.period.label}`} src={preview.url} />
                </div>
              </aside>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
