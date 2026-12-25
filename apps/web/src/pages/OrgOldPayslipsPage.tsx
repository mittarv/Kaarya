import { useCallback, useEffect, useMemo, useState } from "react";
import { Download, FileText, Trash2, Upload } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { downloadFromApi } from "../lib/payroll";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FilePicker from "../ui/FilePicker";
import LoadingMark from "../ui/LoadingMark";
import type { OldPayslipRow } from "../ui/OldPayslipsPanel";
import PagedTable from "../ui/PagedTable";
import SearchField from "../ui/SearchField";
import Select from "../ui/Select";

type EmployeeOption = {
  membershipId: string;
  name: string;
  employeeNumber: string | null;
  employmentStatus: string;
};

type AdminOldPayslip = OldPayslipRow & {
  employee: { membershipId: string; name: string; employeeNumber: string | null };
};

type BulkResult = {
  fileName: string;
  status: "uploaded" | "replaced" | "unmatched" | "invalid";
  message: string;
  employeeName?: string;
  periodLabel?: string;
};

const canManage = (permissions: string[]) =>
  permissions.includes("payroll.edit") || permissions.includes("payroll.create");

export default function OrgOldPayslipsPage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const manage = canManage(permissions);
  const [loading, setLoading] = useState(true);
  const [payslips, setPayslips] = useState<AdminOldPayslip[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [membershipId, setMembershipId] = useState("");
  const [period, setPeriod] = useState("");
  const [singleFile, setSingleFile] = useState<File | null>(null);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState<"single" | "bulk" | null>(null);
  const [bulkResults, setBulkResults] = useState<BulkResult[]>([]);
  const [search, setSearch] = useState("");
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [slipRes, employeeRes] = await Promise.all([
        api<{ success: true; data: { payslips: AdminOldPayslip[] } }>(
          "/api/org/payroll/imported-payslips",
        ),
        api<{ success: true; data: { employees: EmployeeOption[] } }>(
          "/api/org/payroll/imported-payslips/employees",
        ),
      ]);
      setPayslips(slipRes.data.payslips);
      setEmployees(employeeRes.data.employees);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load old payslips.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const employeeOptions = useMemo(
    () =>
      employees.map((row) => ({
        value: row.membershipId,
        label: row.employeeNumber ? `${row.name} · ${row.employeeNumber}` : row.name,
        description: row.employmentStatus === "exited" ? "Exited" : undefined,
      })),
    [employees],
  );

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return payslips;
    return payslips.filter((row) =>
      [row.employee.name, row.employee.employeeNumber, row.period.label, row.fileName]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(needle)),
    );
  }, [payslips, search]);

  const uploadSingle = async () => {
    if (!membershipId || !period || !singleFile) {
      showError("Choose an employee, a month, and a PDF.");
      return;
    }
    const [year, month] = period.split("-");
    setSaving("single");
    try {
      const body = new FormData();
      body.append("membershipId", membershipId);
      body.append("periodYear", year ?? "");
      body.append("periodMonth", String(Number(month)));
      body.append("file", singleFile);
      const res = await api<{ success: true; message: string }>(
        "/api/org/payroll/imported-payslips",
        {
          method: "POST",
          body,
        },
      );
      showSuccess(res.message);
      setSingleFile(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload the payslip.");
    } finally {
      setSaving(null);
    }
  };

  const uploadBulk = async () => {
    if (bulkFiles.length === 0) {
      showError("Choose payslip PDFs or a ZIP file.");
      return;
    }
    setSaving("bulk");
    try {
      const body = new FormData();
      for (const file of bulkFiles) body.append("files", file);
      const res = await api<{ success: true; message: string; data: { results: BulkResult[] } }>(
        "/api/org/payroll/imported-payslips/bulk",
        { method: "POST", body },
      );
      setBulkResults(res.data.results);
      showSuccess(res.message);
      setBulkFiles([]);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload the payslips.");
    } finally {
      setSaving(null);
    }
  };

  const download = async (row: AdminOldPayslip) => {
    if (downloading) return;
    setDownloading(row.id);
    try {
      const month = String(row.period.month).padStart(2, "0");
      await downloadFromApi(
        `/api/org/payroll/employees/${row.employee.membershipId}/imported-payslips/${row.id}/pdf`,
        `${row.employee.employeeNumber || "EMP"}_${row.period.year}-${month}.pdf`,
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslip.");
    } finally {
      setDownloading(null);
    }
  };

  const remove = async () => {
    if (!deleteId) return;
    try {
      await api(`/api/org/payroll/imported-payslips/${deleteId}`, { method: "DELETE" });
      showSuccess("Payslip deleted.");
      setDeleteId(null);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete the payslip.");
    }
  };

  if (loading) return <LoadingMark label="Loading old payslips" />;

  return (
    <div className="payrun-page">
      <header className="payrun-header">
        <div>
          <h1>Old payslips</h1>
          <p>
            Upload payslips from the previous payroll system. Employees see them under My Payslips.
          </p>
        </div>
      </header>

      {manage ? (
        <div className="old-payslip-upload-grid">
          <section className="old-payslip-card">
            <h2>Upload for one employee</h2>
            <label className="field">
              <span>Employee</span>
              <Select
                value={membershipId}
                onChange={setMembershipId}
                options={employeeOptions}
                placeholder="Select employee"
                aria-label="Employee"
              />
            </label>
            <label className="field">
              <span>Month</span>
              <input
                type="month"
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
              />
            </label>
            <FilePicker
              accept="application/pdf,.pdf"
              file={singleFile}
              onChange={setSingleFile}
              label="Choose payslip PDF"
              hint="PDF up to 10 MB"
            />
            <Button onClick={() => void uploadSingle()} disabled={saving !== null}>
              <Upload size={15} aria-hidden />{" "}
              {saving === "single" ? "Uploading…" : "Upload payslip"}
            </Button>
          </section>

          <section className="old-payslip-card">
            <h2>Bulk upload</h2>
            <p>
              Upload PDFs or a ZIP. File names should look like{" "}
              <code>Name-CODE-Aug 2026-Payslip.pdf</code>.
            </p>
            <label className="field">
              <span>Payslip files</span>
              <input
                type="file"
                accept="application/pdf,.pdf,application/zip,.zip"
                multiple
                onChange={(event) => setBulkFiles(Array.from(event.target.files ?? []))}
              />
            </label>
            {bulkFiles.length > 0 ? (
              <p className="old-payslip-file-count">
                {bulkFiles.length} file{bulkFiles.length === 1 ? "" : "s"} selected
              </p>
            ) : null}
            <Button onClick={() => void uploadBulk()} disabled={saving !== null}>
              <Upload size={15} aria-hidden /> {saving === "bulk" ? "Uploading…" : "Upload files"}
            </Button>
          </section>
        </div>
      ) : null}

      {bulkResults.length > 0 ? (
        <PagedTable items={bulkResults} resetKey={bulkResults.length} itemLabel="results">
          {(rows) => (
            <table className="payrun-table data-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Employee</th>
                  <th>Month</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.fileName}>
                    <td>{row.fileName}</td>
                    <td>{row.employeeName ?? "—"}</td>
                    <td>{row.periodLabel ?? "—"}</td>
                    <td>{row.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      ) : null}

      <div className="old-payslip-list-head">
        <h2>Uploaded payslips</h2>
        <SearchField
          aria-label="Search old payslips"
          placeholder="Search employee or month"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {visible.length === 0 ? (
        <div className="payrun-empty">
          <FileText size={30} aria-hidden />
          <h3>No old payslips yet</h3>
          <p>Uploaded payslips will appear here and on each employee’s Payslips screen.</p>
        </div>
      ) : (
        <PagedTable items={visible} resetKey={`${search}|${visible.length}`} itemLabel="payslips">
          {(rows) => (
            <table className="payrun-table data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Month</th>
                  <th>File</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <strong className="payrun-strong">{row.employee.name}</strong>
                      {row.employee.employeeNumber ? (
                        <div className="payrun-muted">{row.employee.employeeNumber}</div>
                      ) : null}
                    </td>
                    <td>{row.period.label}</td>
                    <td>{row.fileName}</td>
                    <td>
                      <div className="old-payslip-row-actions">
                        <button
                          type="button"
                          className="payrun-icon-btn"
                          onClick={() => void download(row)}
                          disabled={downloading === row.id}
                          aria-label={`Download ${row.period.label} payslip for ${row.employee.name}`}
                        >
                          <Download size={16} />
                        </button>
                        {manage ? (
                          <button
                            type="button"
                            className="payrun-icon-btn"
                            onClick={() => setDeleteId(row.id)}
                            aria-label={`Delete ${row.period.label} payslip for ${row.employee.name}`}
                          >
                            <Trash2 size={16} />
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete old payslip"
        description="The employee will no longer see this payslip."
        confirmLabel="Delete"
        danger
        onClose={() => setDeleteId(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
