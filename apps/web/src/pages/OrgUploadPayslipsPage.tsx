import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { openPayrollMonths, type UploadedPayslip } from "../lib/payroll";
import Button from "../ui/Button";
import Callout from "../ui/Callout";
import ConfirmDialog from "../ui/ConfirmDialog";
import FieldLabel from "../ui/FieldLabel";
import FilePicker from "../ui/FilePicker";
import LoadingMark from "../ui/LoadingMark";
import PagedTable from "../ui/PagedTable";
import PayslipPdfDrawer, { type PayslipPdf } from "../ui/PayslipPdfDrawer";
import RowActions from "../ui/RowActions";
import SearchField from "../ui/SearchField";
import Select from "../ui/Select";

type EmployeeOption = {
  membershipId: string;
  name: string;
  employeeNumber: string | null;
  employmentStatus: string;
};

type AdminUploadedPayslip = UploadedPayslip & {
  employee: { membershipId: string; name: string; employeeNumber: string | null };
};

type BulkResult = {
  fileName: string;
  status: "uploaded" | "replaced" | "exists" | "unmatched" | "invalid";
  message: string;
  employeeName?: string;
  periodLabel?: string;
};

const MONTHS_BACK = 120;
const BULK_STATUS: Record<BulkResult["status"], { label: string; className: string }> = {
  uploaded: { label: "Uploaded", className: "is-published" },
  replaced: { label: "Replaced", className: "is-published" },
  exists: { label: "Not uploaded", className: "is-draft" },
  unmatched: { label: "Not uploaded", className: "is-withdrawn" },
  invalid: { label: "Not uploaded", className: "is-withdrawn" },
};

const canManage = (permissions: string[]) =>
  permissions.includes("payroll.edit") || permissions.includes("payroll.create");

const monthKey = (year: number, month: number) => `${year}-${month}`;

const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
};

export default function OrgUploadPayslipsPage({ permissions }: { permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const manage = canManage(permissions);
  const [loading, setLoading] = useState(true);
  const [payslips, setPayslips] = useState<AdminUploadedPayslip[]>([]);
  const [employees, setEmployees] = useState<EmployeeOption[]>([]);
  const [membershipId, setMembershipId] = useState("");
  const [period, setPeriod] = useState("");
  const [takenMonths, setTakenMonths] = useState<ReadonlySet<string>>(new Set());
  const [singleFile, setSingleFile] = useState<File | null>(null);
  const [bulkFiles, setBulkFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState<"single" | "bulk" | null>(null);
  const [confirmSingle, setConfirmSingle] = useState(false);
  const [bulkResults, setBulkResults] = useState<BulkResult[]>([]);
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [search, setSearch] = useState("");
  const [preview, setPreview] = useState<PayslipPdf | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const monthsRequest = useRef(0);

  const load = useCallback(async () => {
    try {
      const [list, people] = await Promise.all([
        api<{ success: true; data: { payslips: AdminUploadedPayslip[] } }>(
          "/api/org/payroll/imported-payslips",
        ),
        api<{ success: true; data: { employees: EmployeeOption[] } }>(
          "/api/org/payroll/imported-payslips/employees",
        ),
      ]);
      setPayslips(list.data.payslips);
      setEmployees(people.data.employees);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load payslips.");
    } finally {
      setLoading(false);
    }
  }, [showError]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMonths = useCallback(async (id: string) => {
    const request = ++monthsRequest.current;
    setTakenMonths(new Set());
    if (!id) return;
    try {
      const res = await api<{
        success: true;
        data: {
          payslips: Array<{ fromEntity?: string | null; period: { year: number; month: number } }>;
        };
      }>(`/api/org/payroll/employees/${id}/payslips`);
      if (request !== monthsRequest.current) return;
      setTakenMonths(
        new Set(
          res.data.payslips
            .filter((row) => !row.fromEntity)
            .map((row) => monthKey(row.period.year, row.period.month)),
        ),
      );
    } catch {
      // The upload itself still refuses to overwrite a month without asking.
    }
  }, []);

  useEffect(() => {
    void loadMonths(membershipId);
  }, [loadMonths, membershipId]);

  const months = useMemo(() => openPayrollMonths(localToday(), [], MONTHS_BACK), []);
  const monthOptions = useMemo(
    () => months.map((row) => ({ value: monthKey(row.year, row.month), label: row.label })),
    [months],
  );
  const employeeOptions = useMemo(
    () =>
      employees.map((row) => ({
        value: row.membershipId,
        label: row.employeeNumber ? `${row.name} · ${row.employeeNumber}` : row.name,
        description: row.employmentStatus === "exited" ? "Exited" : undefined,
      })),
    [employees],
  );

  const employeeName = employees.find((row) => row.membershipId === membershipId)?.name ?? "";
  const periodLabel = monthOptions.find((row) => row.value === period)?.label ?? "";
  const monthTaken = Boolean(membershipId && period && takenMonths.has(period));
  const existingResults = bulkResults.filter((row) => row.status === "exists");

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return payslips;
    return payslips.filter((row) =>
      [row.employee.name, row.employee.employeeNumber ?? "", row.period.label, row.fileName].some(
        (value) => value.toLowerCase().includes(term),
      ),
    );
  }, [payslips, search]);

  const uploadSingle = async (replace: boolean) => {
    if (!membershipId || !period || !singleFile) {
      showError("Choose an employee, a month, and a PDF.");
      return;
    }
    if (monthTaken && !replace) {
      setConfirmSingle(true);
      return;
    }
    const [year, month] = period.split("-");
    setSaving("single");
    try {
      const body = new FormData();
      body.append("membershipId", membershipId);
      body.append("periodYear", year ?? "");
      body.append("periodMonth", month ?? "");
      if (replace) body.append("replace", "1");
      body.append("file", singleFile);
      const res = await api<{ success: true; message: string }>(
        "/api/org/payroll/imported-payslips",
        { method: "POST", body },
      );
      showSuccess(res.message);
      setConfirmSingle(false);
      setSingleFile(null);
      setPeriod("");
      await Promise.all([load(), loadMonths(membershipId)]);
    } catch (err) {
      if (err instanceof ApiError && err.code === "payslip_exists") {
        setTakenMonths((current) => new Set([...current, period]));
        setConfirmSingle(true);
        return;
      }
      setConfirmSingle(false);
      showError(err instanceof Error ? err.message : "Could not upload the payslip.");
    } finally {
      setSaving(null);
    }
  };

  const uploadBulk = async (replaceNames?: string[]) => {
    if (bulkFiles.length === 0) {
      showError("Choose payslip PDFs or a ZIP file.");
      return;
    }
    setSaving("bulk");
    try {
      const body = new FormData();
      if (replaceNames) body.append("replace", JSON.stringify(replaceNames));
      for (const file of bulkFiles) body.append("files", file);
      const res = await api<{ success: true; message: string; data: { results: BulkResult[] } }>(
        "/api/org/payroll/imported-payslips/bulk",
        { method: "POST", body },
      );
      const { results } = res.data;
      setBulkResults((current) =>
        replaceNames ? [...current.filter((row) => row.status !== "exists"), ...results] : results,
      );
      const askToReplace = results.some((row) => row.status === "exists");
      setConfirmBulk(askToReplace);
      if (!askToReplace) {
        setBulkFiles([]);
        const allSaved = results.every(
          (row) => row.status === "uploaded" || row.status === "replaced",
        );
        (allSaved ? showSuccess : showError)(res.message);
      }
      await Promise.all([load(), loadMonths(membershipId)]);
    } catch (err) {
      setConfirmBulk(false);
      showError(err instanceof Error ? err.message : "Could not upload the payslips.");
    } finally {
      setSaving(null);
    }
  };

  const open = (row: AdminUploadedPayslip) =>
    setPreview({
      path: `/api/org/payroll/employees/${row.employee.membershipId}/imported-payslips/${row.id}/pdf`,
      title: row.employee.name,
      period: row.period.label,
      fileName: row.fileName,
    });

  const remove = async () => {
    if (!deleteId) return;
    try {
      await api(`/api/org/payroll/imported-payslips/${deleteId}`, { method: "DELETE" });
      showSuccess("Payslip deleted.");
      await Promise.all([load(), loadMonths(membershipId)]);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete the payslip.");
    } finally {
      setDeleteId(null);
    }
  };

  if (loading) return <LoadingMark label="Loading payslips" />;

  return (
    <div className="payrun-page">
      <header className="payrun-header">
        <div>
          <h1>Upload payslips</h1>
          <p>Add payslips from your previous payroll system. Employees see them in My Payslips.</p>
        </div>
      </header>

      {manage ? (
        <div className="payslip-upload-grid">
          <section className="payslip-upload-card">
            <div>
              <h2>Upload for one employee</h2>
              <p>Pick the employee and month, then add the PDF.</p>
            </div>
            <div className="payslip-upload-fields">
              <div className="field">
                <FieldLabel htmlFor="payslip-employee" required>
                  Employee
                </FieldLabel>
                <Select
                  id="payslip-employee"
                  value={membershipId}
                  onChange={setMembershipId}
                  options={employeeOptions}
                  placeholder="Select employee"
                  searchPlaceholder="Search employee"
                  aria-label="Employee"
                />
              </div>
              <div className="field">
                <FieldLabel htmlFor="payslip-month" required>
                  Month
                </FieldLabel>
                <Select
                  id="payslip-month"
                  value={period}
                  onChange={setPeriod}
                  options={monthOptions}
                  placeholder="Select month"
                  searchPlaceholder="Search month or year"
                  menuClassName="payslip-month-menu"
                  aria-label="Month"
                  renderLabel={(option) => (
                    <span className="payslip-month-option">
                      {option.label}
                      {takenMonths.has(option.value) ? <small>Has payslip</small> : null}
                    </span>
                  )}
                />
              </div>
            </div>
            {monthTaken ? (
              <Callout title={`${periodLabel} already has a payslip`} dismissible={false}>
                Uploading a new file will replace it for {employeeName}.
              </Callout>
            ) : null}
            <FilePicker
              accept="application/pdf,.pdf"
              file={singleFile}
              onChange={setSingleFile}
              label="Choose or drop the payslip PDF"
              hint="PDF up to 10 MB"
            />
            <div className="payslip-upload-actions">
              <Button onClick={() => void uploadSingle(false)} disabled={saving !== null}>
                <Upload size={15} aria-hidden />{" "}
                {saving === "single" ? "Uploading…" : "Upload payslip"}
              </Button>
            </div>
          </section>

          <section className="payslip-upload-card">
            <div>
              <h2>Bulk upload</h2>
              <p>Add many PDFs at once, or one ZIP.</p>
            </div>
            <FilePicker
              accept="application/pdf,.pdf,application/zip,.zip"
              file={null}
              onChange={() => undefined}
              onFiles={setBulkFiles}
              label={
                bulkFiles.length === 0
                  ? "Choose or drop PDFs or a ZIP"
                  : bulkFiles.length === 1
                    ? bulkFiles[0]!.name
                    : `${bulkFiles.length} files selected`
              }
              hint={
                bulkFiles.length > 0 ? "Click to replace" : "PDF up to 10 MB each, 50 MB in total"
              }
            />
            <p>
              Name each file with the employee’s name, code and month:
              <code>Name-CODE-Aug 2026-Payslip.pdf</code>
            </p>
            <div className="payslip-upload-actions">
              <Button onClick={() => void uploadBulk()} disabled={saving !== null}>
                <Upload size={15} aria-hidden /> {saving === "bulk" ? "Uploading…" : "Upload files"}
              </Button>
            </div>
          </section>
        </div>
      ) : null}

      {bulkResults.length > 0 ? (
        <section className="payslip-bulk-results" aria-label="Bulk upload results">
          <div className="payslip-list-head">
            <h2>Bulk upload results</h2>
            <Button variant="ghost" onClick={() => setBulkResults([])}>
              Clear results
            </Button>
          </div>
          <PagedTable items={bulkResults} resetKey={bulkResults} itemLabel="results">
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
                  {rows.map((row, index) => (
                    <tr key={`${row.fileName}-${index}`}>
                      <td>{row.fileName}</td>
                      <td>{row.employeeName ?? "—"}</td>
                      <td>{row.periodLabel ?? "—"}</td>
                      <td>
                        <span className={`payrun-status ${BULK_STATUS[row.status].className}`}>
                          {BULK_STATUS[row.status].label}
                        </span>
                        {row.status !== "uploaded" ? (
                          <div className="payrun-muted">{row.message}</div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </PagedTable>
        </section>
      ) : null}

      <div className="payslip-list-head">
        <h2>Uploaded payslips</h2>
        <SearchField
          aria-label="Search uploaded payslips"
          placeholder="Search employee or month"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {visible.length === 0 ? (
        <div className="payrun-empty">
          <FileText size={30} aria-hidden />
          <h3>{payslips.length > 0 ? "No matching payslips" : "No uploaded payslips yet"}</h3>
          <p>
            {payslips.length > 0
              ? "Try another employee or month."
              : "Payslips you upload appear here and in the employee’s payslips."}
          </p>
        </div>
      ) : (
        <PagedTable items={visible} resetKey={search} itemLabel="payslips">
          {(rows) => (
            <table className="payrun-table data-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Month</th>
                  <th>File</th>
                  <th className="payrun-col-actions" aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="is-clickable" onClick={() => open(row)}>
                    <td>
                      <strong className="payrun-strong">{row.employee.name}</strong>
                      {row.employee.employeeNumber ? (
                        <div className="payrun-muted">{row.employee.employeeNumber}</div>
                      ) : null}
                    </td>
                    <td>{row.period.label}</td>
                    <td>{row.fileName}</td>
                    <td className="payrun-col-actions" onClick={(event) => event.stopPropagation()}>
                      <RowActions
                        subject={`${row.period.label} payslip for ${row.employee.name}`}
                        items={[
                          { kind: "view", onSelect: () => open(row) },
                          ...(manage
                            ? [{ kind: "delete" as const, onSelect: () => setDeleteId(row.id) }]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </PagedTable>
      )}

      {preview ? <PayslipPdfDrawer pdf={preview} onClose={() => setPreview(null)} /> : null}

      <ConfirmDialog
        open={confirmSingle}
        title={`Replace the ${periodLabel} payslip?`}
        description={`${employeeName} already has a payslip for ${periodLabel}. The new file will replace it, and the employee will see only the new one.`}
        confirmLabel="Replace payslip"
        cancelLabel="Keep current"
        busy={saving === "single"}
        onClose={() => setConfirmSingle(false)}
        onConfirm={() => void uploadSingle(true)}
      />
      <ConfirmDialog
        open={confirmBulk}
        title={
          existingResults.length === 1
            ? "Replace 1 payslip?"
            : `Replace ${existingResults.length} payslips?`
        }
        description={
          existingResults.length === 1
            ? "One file is for a month that already has a payslip, so it was not uploaded. Replace the existing payslip with it?"
            : `${existingResults.length} files are for months that already have a payslip, so they were not uploaded. Replace the existing payslips with them?`
        }
        confirmLabel={existingResults.length === 1 ? "Replace payslip" : "Replace payslips"}
        cancelLabel="Keep current"
        busy={saving === "bulk"}
        onClose={() => {
          setConfirmBulk(false);
          setBulkFiles([]);
        }}
        onConfirm={() => void uploadBulk(existingResults.map((row) => row.fileName))}
      />
      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete uploaded payslip"
        description="The employee will no longer see this file. If Kaarya payroll has a payslip for the same month, that one is shown again."
        confirmLabel="Delete"
        danger
        onClose={() => setDeleteId(null)}
        onConfirm={() => void remove()}
      />
    </div>
  );
}
