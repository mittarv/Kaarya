import { formatDateTime12 } from "../lib/shift-time";
import { useAppSnackbar } from "../lib/app-snackbar";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  RotateCcw,
  Upload,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { readRequestOrganizationId } from "../lib/org-routes";
import Button from "./Button";
import PagedTable from "./PagedTable";

type RowMessage = {
  type: "error" | "warning";
  field?: string;
  message: string;
};

type ValidatedRow = {
  rowNumber: number;
  raw: Record<string, string>;
  status: "valid" | "warning" | "error";
  messages: RowMessage[];
  employeeNumber?: string;
  firstName?: string;
  lastName?: string;
  workEmail?: string;
  departmentId?: string;
  designationId?: string;
  joinedOn?: string;
  employmentType?: string | null;
  employmentStatus?: "active" | "exited";
  lastWorkingDay?: string | null;
  dependsOnRowNumber?: number | null;
};

type ValidationSummary = {
  batchId: string;
  fileName: string;
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  rows: ValidatedRow[];
};

type ImportBatchResult = {
  batchId: string;
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  failedRows: number;
  welcomeEmailsSent: number;
};

type HistoricalBatch = {
  id: string;
  fileName: string;
  status: string;
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  importedRows: number;
  sendWelcomeEmails: boolean;
  createdAt: string;
  completedAt: string | null;
  uploadedByUser?: {
    firstName: string;
    lastName: string;
    email: string;
  };
};

type Props = {
  open: boolean;
  canViewHistory?: boolean;
  onClose: () => void;
  onSuccess: () => void;
};

const downloadFile = async (url: string, filename: string) => {
  const token = getToken();
  const org = readRequestOrganizationId();
  const response = await fetch(url, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(org ? { "x-organization-id": org } : {}),
    },
  });
  if (!response.ok) {
    throw new Error("Download failed");
  }
  const blob = await response.blob();
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = blobUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(blobUrl);
};

export default function BulkOnboardModal({
  open,
  canViewHistory = true,
  onClose,
  onSuccess,
}: Props) {
  const { showError } = useAppSnackbar();
  const [activeTab, setActiveTab] = useState<"upload" | "history">("upload");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<ValidationSummary | null>(null);
  const [filterStatus, setFilterStatus] = useState<"all" | "valid" | "warning" | "error">("all");
  const [sendWelcomeEmails, setSendWelcomeEmails] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportBatchResult | null>(null);
  const [historyList, setHistoryList] = useState<HistoricalBatch[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      // Reset state on close
      setSelectedFile(null);
      setValidating(false);
      setValidationResult(null);
      setFilterStatus("all");
      setSendWelcomeEmails(false);
      setImporting(false);
      setImportResult(null);
      setError(null);
      setActiveTab("upload");
    }
  }, [open]);

  useEffect(() => {
    if (open && activeTab === "history" && canViewHistory) {
      void loadHistory();
    }
  }, [open, activeTab, canViewHistory]);

  const loadHistory = async () => {
    setHistoryLoading(true);
    setError(null);
    try {
      const res = await api<{ success: true; data: HistoricalBatch[] }>(
        "/api/org/employees/bulk-onboard/history",
      );
      setHistoryList(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load import history.");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleDownloadTemplate = async (format: "xlsx" | "csv") => {
    setDownloading(`template-${format}`);
    try {
      await downloadFile(
        `/api/org/employees/bulk-onboard/template?format=${format}`,
        `employee_bulk_onboard_template.${format}`,
      );
    } catch {
      showError("Failed to download template", "Please try again.");
    } finally {
      setDownloading(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      setError(null);
      setValidationResult(null);
      setImportResult(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      setSelectedFile(file);
      setError(null);
      setValidationResult(null);
      setImportResult(null);
    }
  };

  const handleValidate = async () => {
    if (!selectedFile) return;

    setValidating(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const res = await api<{ success: true; data: ValidationSummary }>(
        "/api/org/employees/bulk-onboard/upload",
        {
          method: "POST",
          body: formData,
        },
      );

      setValidationResult(res.data);
      if (res.data.errorRows > 0) {
        setFilterStatus("error");
      } else if (res.data.warningRows > 0) {
        setFilterStatus("warning");
      } else {
        setFilterStatus("all");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to validate file.");
    } finally {
      setValidating(false);
    }
  };

  const handleImport = async () => {
    if (!validationResult) return;

    setImporting(true);
    setError(null);
    try {
      const res = await api<{ success: true; data: ImportBatchResult }>(
        `/api/org/employees/bulk-onboard/batches/${validationResult.batchId}/import`,
        {
          method: "POST",
          body: JSON.stringify({ sendWelcomeEmails }),
        },
      );

      setImportResult(res.data);
      onSuccess(); // Refresh people roster in background
    } catch (err) {
      showError("Employee import failed", err instanceof Error ? err.message : undefined);
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadErrors = async (batchId: string, format: "csv" | "xlsx" = "csv") => {
    setDownloading(`errors-${batchId}`);
    try {
      await downloadFile(
        `/api/org/employees/bulk-onboard/batches/${batchId}/errors?format=${format}`,
        `bulk_onboard_errors_${batchId}.${format}`,
      );
    } catch {
      showError("Failed to download error report");
    } finally {
      setDownloading(null);
    }
  };

  if (!open) return null;

  const filteredRows = validationResult?.rows.filter((r) => {
    if (filterStatus === "all") return true;
    return r.status === filterStatus;
  });

  return (
    <div className="guide-overlay" role="presentation" onClick={onClose}>
      <div
        className="guide-modal guide-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-onboard-title"
        style={{
          width: "min(68rem, 96vw)",
          maxHeight: "92vh",
          display: "flex",
          flexDirection: "column",
          padding: "1.5rem",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div
          className="guide-modal-head"
          style={{
            borderBottom: "1px solid var(--border)",
            paddingBottom: "1rem",
            marginBottom: "1rem",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem" }}>
            <div
              style={{
                width: "2.5rem",
                height: "2.5rem",
                borderRadius: "var(--radius)",
                background: "var(--primary-subtle, rgba(59, 130, 246, 0.1))",
                color: "var(--primary)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Users size={20} />
            </div>
            <div>
              <h2 id="bulk-onboard-title" style={{ margin: 0, fontSize: "1.25rem" }}>
                Bulk Employee Onboarding & Migration
              </h2>
              <p className="hint" style={{ margin: "0.2rem 0 0 0", fontSize: "0.85rem" }}>
                Upload spreadsheet data to onboard teams or migrate historical employee master
                records.
              </p>
            </div>
          </div>
          <button type="button" className="guide-modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Tab Navigation */}
        {canViewHistory ? (
          <div
            style={{
              display: "flex",
              gap: "0.5rem",
              borderBottom: "1px solid var(--border)",
              marginBottom: "1.25rem",
            }}
          >
            <button
              type="button"
              className={`text-btn${activeTab === "upload" ? " is-active" : ""}`}
              style={{
                padding: "0.5rem 1rem",
                borderBottom:
                  activeTab === "upload" ? "2px solid var(--primary)" : "2px solid transparent",
                fontWeight: activeTab === "upload" ? 600 : 400,
                color: activeTab === "upload" ? "var(--primary)" : "var(--muted)",
                borderRadius: 0,
              }}
              onClick={() => setActiveTab("upload")}
            >
              <Upload size={14} style={{ display: "inline", marginRight: "0.4rem" }} />
              Upload & Validate
            </button>
            <button
              type="button"
              className={`text-btn${activeTab === "history" ? " is-active" : ""}`}
              style={{
                padding: "0.5rem 1rem",
                borderBottom:
                  activeTab === "history" ? "2px solid var(--primary)" : "2px solid transparent",
                fontWeight: activeTab === "history" ? 600 : 400,
                color: activeTab === "history" ? "var(--primary)" : "var(--muted)",
                borderRadius: 0,
              }}
              onClick={() => setActiveTab("history")}
            >
              <History size={14} style={{ display: "inline", marginRight: "0.4rem" }} />
              Import History
            </button>
          </div>
        ) : null}

        {/* Error Banner */}
        {error ? (
          <div
            style={{
              padding: "0.75rem 1rem",
              background: "rgba(239, 68, 68, 0.1)",
              color: "var(--danger, #ef4444)",
              borderRadius: "var(--radius)",
              marginBottom: "1rem",
              fontSize: "0.875rem",
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        ) : null}

        {/* Main Body */}
        <div
          className="bulk-modal-scroll-body"
          style={{ flex: 1, overflowY: "auto", minHeight: 0 }}
        >
          {activeTab === "history" ? (
            /* Tab: Import History */
            <div>
              {historyLoading ? (
                <div style={{ textAlign: "center", padding: "3rem", color: "var(--muted)" }}>
                  Loading import history…
                </div>
              ) : historyList.length === 0 ? (
                <div style={{ textAlign: "center", padding: "3rem", color: "var(--muted)" }}>
                  <History size={36} style={{ margin: "0 auto 0.75rem auto", opacity: 0.5 }} />
                  <p>No previous employee bulk imports recorded yet.</p>
                </div>
              ) : (
                <PagedTable
                  items={historyList}
                  resetKey={historyList.length}
                  itemLabel="imports"
                  className="bulk-history-table-wrap"
                >
                  {(pageRows) => (
                    <table
                      className="people-table"
                      style={{ width: "100%", fontSize: "0.875rem", borderCollapse: "collapse" }}
                    >
                      <thead
                        style={{
                          position: "sticky",
                          top: 0,
                          background: "var(--surface)",
                          zIndex: 2,
                          boxShadow: "0 1px 0 var(--border)",
                        }}
                      >
                        <tr>
                          <th style={{ padding: "0.75rem 1rem", textAlign: "left" }}>Date</th>
                          <th style={{ padding: "0.75rem 1rem", textAlign: "left" }}>File Name</th>
                          <th style={{ padding: "0.75rem 1rem", textAlign: "left" }}>
                            Uploaded By
                          </th>
                          <th style={{ padding: "0.75rem 1rem", textAlign: "left" }}>Status</th>
                          <th style={{ padding: "0.75rem 1rem", textAlign: "left" }}>
                            Imported / Total
                          </th>
                          <th style={{ padding: "0.75rem 1rem", textAlign: "left" }}>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map((b) => {
                          const isCompleted = b.status === "completed";
                          return (
                            <tr
                              key={b.id}
                              style={{
                                borderBottom: "1px solid var(--border)",
                                background: "transparent",
                                transition: "background 0.15s ease",
                              }}
                            >
                              <td
                                style={{
                                  padding: "0.85rem 1rem",
                                  verticalAlign: "middle",
                                  fontWeight: 400,
                                }}
                              >
                                {formatDateTime12(b.createdAt)}
                              </td>
                              <td
                                style={{
                                  padding: "0.85rem 1rem",
                                  verticalAlign: "middle",
                                  fontWeight: 500,
                                }}
                              >
                                {b.fileName}
                              </td>
                              <td
                                style={{
                                  padding: "0.85rem 1rem",
                                  verticalAlign: "middle",
                                }}
                              >
                                {b.uploadedByUser
                                  ? `${b.uploadedByUser.firstName} ${b.uploadedByUser.lastName || ""}`
                                  : "—"}
                              </td>
                              <td
                                style={{
                                  padding: "0.85rem 1rem",
                                  verticalAlign: "middle",
                                }}
                              >
                                <span
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.3rem",
                                    padding: "0.2rem 0.55rem",
                                    borderRadius: "999px",
                                    fontSize: "0.75rem",
                                    fontWeight: 600,
                                    textTransform: "capitalize",
                                    background: isCompleted
                                      ? "rgba(16, 185, 129, 0.15)"
                                      : b.status === "failed"
                                        ? "rgba(239, 68, 68, 0.12)"
                                        : "rgba(245, 158, 11, 0.12)",
                                    color: isCompleted
                                      ? "rgb(16, 185, 129)"
                                      : b.status === "failed"
                                        ? "rgb(239, 68, 68)"
                                        : "rgb(217, 119, 6)",
                                  }}
                                >
                                  {isCompleted ? (
                                    <CheckCircle2 size={12} strokeWidth={2.5} />
                                  ) : null}
                                  {b.status}
                                </span>
                              </td>
                              <td
                                style={{
                                  padding: "0.85rem 1rem",
                                  verticalAlign: "middle",
                                }}
                              >
                                <strong>{b.importedRows}</strong> / {b.totalRows}
                                {b.errorRows > 0 ? (
                                  <span
                                    style={{
                                      color: "var(--danger, #ef4444)",
                                      marginLeft: "0.4rem",
                                    }}
                                  >
                                    ({b.errorRows} errors)
                                  </span>
                                ) : null}
                              </td>
                              <td
                                style={{
                                  padding: "0.85rem 1rem",
                                  verticalAlign: "middle",
                                }}
                              >
                                {b.errorRows > 0 || b.warningRows > 0 ? (
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    disabled={downloading === `errors-${b.id}`}
                                    onClick={() => handleDownloadErrors(b.id, "csv")}
                                  >
                                    <Download size={14} style={{ marginRight: "0.3rem" }} />
                                    Error Report
                                  </Button>
                                ) : (
                                  <span style={{ color: "var(--muted)", fontSize: "0.75rem" }}>
                                    —
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </PagedTable>
              )}
            </div>
          ) : importResult ? (
            /* Step 3: Import Complete View */
            <div style={{ textAlign: "center", padding: "2.5rem 1rem" }}>
              <div
                style={{
                  width: "4rem",
                  height: "4rem",
                  borderRadius: "50%",
                  background: "rgba(16, 185, 129, 0.12)",
                  color: "rgb(16, 185, 129)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  margin: "0 auto 1.5rem auto",
                }}
              >
                <CheckCircle2 size={36} />
              </div>
              <h3 style={{ fontSize: "1.4rem", margin: "0 0 0.5rem 0" }}>Import Complete!</h3>
              <p className="hint" style={{ maxWidth: "28rem", margin: "0 auto 1.75rem auto" }}>
                Employee master data has been provisioned into this entity.
              </p>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(3, 1fr)",
                  gap: "1rem",
                  maxWidth: "36rem",
                  margin: "0 auto 2rem auto",
                  textAlign: "left",
                }}
              >
                <div
                  style={{
                    padding: "1rem",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                    background: "var(--surface)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>
                    Employees Created
                  </div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 700, color: "rgb(16, 185, 129)" }}>
                    {importResult.importedRows}
                  </div>
                </div>

                <div
                  style={{
                    padding: "1rem",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                    background: "var(--surface)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>Rows Skipped</div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 700 }}>
                    {importResult.skippedRows}
                  </div>
                </div>

                <div
                  style={{
                    padding: "1rem",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                    background: "var(--surface)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>Welcome Emails</div>
                  <div style={{ fontSize: "1.5rem", fontWeight: 700 }}>
                    {importResult.welcomeEmailsSent}
                  </div>
                </div>
              </div>

              <div style={{ display: "flex", justifyContent: "center", gap: "1rem" }}>
                {importResult.failedRows > 0 ||
                (validationResult && validationResult.errorRows > 0) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => handleDownloadErrors(importResult.batchId, "csv")}
                  >
                    <Download size={15} style={{ marginRight: "0.4rem" }} />
                    Download Error Report
                  </Button>
                ) : null}
                <Button type="button" onClick={onClose}>
                  Done
                </Button>
              </div>
            </div>
          ) : validationResult ? (
            /* Step 2: Validation Results & Confirmation View */
            <div>
              {/* Summary stat cards */}
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(4, 1fr)",
                  gap: "0.75rem",
                  marginBottom: "1.25rem",
                }}
              >
                <div
                  style={{
                    padding: "0.75rem 1rem",
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>Total Rows</div>
                  <div style={{ fontSize: "1.4rem", fontWeight: 700 }}>
                    {validationResult.totalRows}
                  </div>
                </div>

                <div
                  style={{
                    padding: "0.75rem 1rem",
                    border: "1px solid rgba(16, 185, 129, 0.3)",
                    borderRadius: "var(--radius)",
                    background: "rgba(16, 185, 129, 0.05)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", color: "rgb(16, 185, 129)" }}>Valid Rows</div>
                  <div style={{ fontSize: "1.4rem", fontWeight: 700, color: "rgb(16, 185, 129)" }}>
                    {validationResult.validRows}
                  </div>
                </div>

                <div
                  style={{
                    padding: "0.75rem 1rem",
                    border: "1px solid rgba(245, 158, 11, 0.3)",
                    borderRadius: "var(--radius)",
                    background: "rgba(245, 158, 11, 0.05)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", color: "rgb(245, 158, 11)" }}>Warnings</div>
                  <div style={{ fontSize: "1.4rem", fontWeight: 700, color: "rgb(245, 158, 11)" }}>
                    {validationResult.warningRows}
                  </div>
                </div>

                <div
                  style={{
                    padding: "0.75rem 1rem",
                    border: "1px solid rgba(239, 68, 68, 0.3)",
                    borderRadius: "var(--radius)",
                    background: "rgba(239, 68, 68, 0.05)",
                  }}
                >
                  <div style={{ fontSize: "0.75rem", color: "rgb(239, 68, 68)" }}>Errors</div>
                  <div style={{ fontSize: "1.4rem", fontWeight: 700, color: "rgb(239, 68, 68)" }}>
                    {validationResult.errorRows}
                  </div>
                </div>
              </div>

              {/* Filter controls */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: "0.75rem",
                }}
              >
                <div style={{ display: "flex", gap: "0.5rem" }}>
                  <button
                    type="button"
                    className={`text-btn${filterStatus === "all" ? " is-active" : ""}`}
                    style={{
                      padding: "0.3rem 0.6rem",
                      fontSize: "0.8rem",
                      borderRadius: "4px",
                      background: filterStatus === "all" ? "var(--primary)" : "var(--surface)",
                      color: filterStatus === "all" ? "#fff" : "inherit",
                    }}
                    onClick={() => setFilterStatus("all")}
                  >
                    All ({validationResult.totalRows})
                  </button>
                  <button
                    type="button"
                    className={`text-btn${filterStatus === "valid" ? " is-active" : ""}`}
                    style={{
                      padding: "0.3rem 0.6rem",
                      fontSize: "0.8rem",
                      borderRadius: "4px",
                      background: filterStatus === "valid" ? "rgb(16, 185, 129)" : "var(--surface)",
                      color: filterStatus === "valid" ? "#fff" : "inherit",
                    }}
                    onClick={() => setFilterStatus("valid")}
                  >
                    Valid ({validationResult.validRows})
                  </button>
                  <button
                    type="button"
                    className={`text-btn${filterStatus === "warning" ? " is-active" : ""}`}
                    style={{
                      padding: "0.3rem 0.6rem",
                      fontSize: "0.8rem",
                      borderRadius: "4px",
                      background:
                        filterStatus === "warning" ? "rgb(245, 158, 11)" : "var(--surface)",
                      color: filterStatus === "warning" ? "#fff" : "inherit",
                    }}
                    onClick={() => setFilterStatus("warning")}
                  >
                    Warnings ({validationResult.warningRows})
                  </button>
                  <button
                    type="button"
                    className={`text-btn${filterStatus === "error" ? " is-active" : ""}`}
                    style={{
                      padding: "0.3rem 0.6rem",
                      fontSize: "0.8rem",
                      borderRadius: "4px",
                      background: filterStatus === "error" ? "rgb(239, 68, 68)" : "var(--surface)",
                      color: filterStatus === "error" ? "#fff" : "inherit",
                    }}
                    onClick={() => setFilterStatus("error")}
                  >
                    Errors ({validationResult.errorRows})
                  </button>
                </div>

                {validationResult.errorRows > 0 || validationResult.warningRows > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={Boolean(downloading)}
                    onClick={() => handleDownloadErrors(validationResult.batchId, "csv")}
                  >
                    <Download size={14} style={{ marginRight: "0.3rem" }} />
                    Download Error Report
                  </Button>
                ) : null}
              </div>

              {/* Rows preview table */}
              <PagedTable
                items={filteredRows ?? []}
                resetKey={filterStatus}
                itemLabel="rows"
                className="bulk-preview-table-wrap"
              >
                {(pageRows) => (
                  <table
                    style={{
                      width: "100%",
                      minWidth: "64rem",
                      fontSize: "0.85rem",
                      borderCollapse: "collapse",
                      textAlign: "left",
                    }}
                  >
                    <thead
                      style={{
                        position: "sticky",
                        top: 0,
                        background: "var(--surface)",
                        zIndex: 2,
                        boxShadow: "0 1px 0 var(--border)",
                      }}
                    >
                      <tr
                        style={{
                          background: "var(--surface-subtle, rgba(0,0,0,0.02))",
                          borderBottom: "1px solid var(--border)",
                        }}
                      >
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            width: "3.5rem",
                            whiteSpace: "nowrap",
                            color: "var(--muted)",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          #
                        </th>
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            width: "7.5rem",
                            whiteSpace: "nowrap",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          Status
                        </th>
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            width: "8.5rem",
                            whiteSpace: "nowrap",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          Employee ID
                        </th>
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            width: "11rem",
                            whiteSpace: "nowrap",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          Name
                        </th>
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            width: "14rem",
                            whiteSpace: "nowrap",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          Work Email
                        </th>
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            width: "10rem",
                            whiteSpace: "nowrap",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          Department
                        </th>
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            width: "11rem",
                            whiteSpace: "nowrap",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          Job Title
                        </th>
                        <th
                          style={{
                            padding: "0.8rem 1rem",
                            minWidth: "16rem",
                            fontWeight: 600,
                            borderBottom: "1px solid var(--border)",
                          }}
                        >
                          Messages / Details
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredRows?.length === 0 ? (
                        <tr>
                          <td
                            colSpan={8}
                            style={{
                              textAlign: "center",
                              padding: "2.5rem 1rem",
                              color: "var(--muted)",
                            }}
                          >
                            No rows match this filter.
                          </td>
                        </tr>
                      ) : (
                        pageRows.map((row) => (
                          <tr
                            key={row.rowNumber}
                            style={{
                              borderBottom: "1px solid var(--border)",
                              background:
                                row.status === "error"
                                  ? "rgba(239, 68, 68, 0.04)"
                                  : row.status === "warning"
                                    ? "rgba(245, 158, 11, 0.04)"
                                    : undefined,
                              transition: "background 0.12s ease",
                            }}
                          >
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                color: "var(--muted)",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              #{row.rowNumber}
                            </td>
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "0.3rem",
                                  padding: "0.2rem 0.5rem",
                                  borderRadius: "4px",
                                  fontSize: "0.72rem",
                                  fontWeight: 650,
                                  textTransform: "uppercase",
                                  letterSpacing: "0.02em",
                                  background:
                                    row.status === "valid"
                                      ? "rgba(16, 185, 129, 0.12)"
                                      : row.status === "warning"
                                        ? "rgba(245, 158, 11, 0.12)"
                                        : "rgba(239, 68, 68, 0.12)",
                                  color:
                                    row.status === "valid"
                                      ? "rgb(16, 185, 129)"
                                      : row.status === "warning"
                                        ? "rgb(245, 158, 11)"
                                        : "rgb(239, 68, 68)",
                                }}
                              >
                                {row.status === "valid" ? (
                                  <CheckCircle2 size={12} />
                                ) : row.status === "warning" ? (
                                  <AlertTriangle size={12} />
                                ) : (
                                  <AlertCircle size={12} />
                                )}
                                {row.status}
                              </span>
                            </td>
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                fontWeight: 600,
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              {row.employeeNumber || "—"}
                            </td>
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                fontWeight: 500,
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              {row.firstName ? `${row.firstName} ${row.lastName || ""}` : "—"}
                            </td>
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                                color: "var(--muted)",
                              }}
                            >
                              {row.workEmail || "—"}
                            </td>
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              {row.raw?.Department || "—"}
                            </td>
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                whiteSpace: "nowrap",
                                verticalAlign: "middle",
                              }}
                            >
                              {row.raw?.["Job Title"] || "—"}
                            </td>
                            <td
                              style={{
                                padding: "0.8rem 1rem",
                                verticalAlign: "middle",
                                minWidth: "16rem",
                              }}
                            >
                              {row.messages.length === 0 ? (
                                <span
                                  style={{
                                    color: "rgb(16, 185, 129)",
                                    fontWeight: 500,
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.35rem",
                                  }}
                                >
                                  <CheckCircle2 size={13} />
                                  Ready to import
                                </span>
                              ) : (
                                <ul
                                  style={{
                                    margin: 0,
                                    paddingLeft: "1.1rem",
                                    fontSize: "0.775rem",
                                    lineHeight: 1.45,
                                  }}
                                >
                                  {row.messages.map((m, idx) => (
                                    <li
                                      key={idx}
                                      style={{
                                        color:
                                          m.type === "error"
                                            ? "var(--danger, #ef4444)"
                                            : "rgb(245, 158, 11)",
                                      }}
                                    >
                                      <strong>{m.field ? `${m.field}: ` : ""}</strong>
                                      {m.message}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </PagedTable>

              {/* Welcome email options & Confirm action */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  padding: "1rem",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  background: "var(--surface-muted, rgba(0, 0, 0, 0.02))",
                }}
              >
                <label
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "0.6rem",
                    cursor: "pointer",
                    fontSize: "0.875rem",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={sendWelcomeEmails}
                    onChange={(e) => setSendWelcomeEmails(e.target.checked)}
                  />
                  <span>
                    <strong>Send welcome emails now</strong>
                    <span
                      style={{
                        display: "block",
                        fontSize: "0.75rem",
                        color: "var(--muted)",
                        marginTop: "0.1rem",
                      }}
                    >
                      If unchecked, employees are created without notifications (recommended for
                      data migration).
                    </span>
                  </span>
                </label>

                <div style={{ display: "flex", gap: "0.75rem" }}>
                  <Button
                    type="button"
                    variant="ghost"
                    className="bulk-modal-btn is-ghost"
                    onClick={() => {
                      setValidationResult(null);
                      setSelectedFile(null);
                    }}
                    disabled={importing}
                  >
                    <RotateCcw size={14} />
                    <span>Re-upload</span>
                  </Button>

                  <Button
                    type="button"
                    className="bulk-modal-btn is-primary"
                    onClick={handleImport}
                    disabled={validationResult.validRows === 0 || importing}
                  >
                    {importing ? (
                      "Importing employees…"
                    ) : (
                      <>
                        <UserCheck size={15} />
                        <span>Import Valid Rows ({validationResult.validRows})</span>
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          ) : (
            /* Step 1: Upload Template View */
            <div style={{ display: "flex", flexDirection: "column", gap: "1.5rem" }}>
              {/* Template Download Card */}
              <div
                style={{
                  padding: "1.25rem",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  background: "var(--surface)",
                }}
              >
                <div
                  style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
                >
                  <div>
                    <h4 style={{ margin: "0 0 0.25rem 0", fontSize: "1rem" }}>
                      1. Download Standard Template
                    </h4>
                    <p className="hint" style={{ margin: 0, fontSize: "0.825rem" }}>
                      The template includes pre-filled headers and an "Allowed Values" sheet with
                      your active departments, job roles, business units, levels, shifts, and
                      centers.
                    </p>
                  </div>
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Button
                      type="button"
                      variant="ghost"
                      className="bulk-template-btn"
                      disabled={downloading === "template-xlsx"}
                      onClick={() => handleDownloadTemplate("xlsx")}
                    >
                      <FileSpreadsheet size={15} />
                      <span>Excel (.xlsx)</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="bulk-template-btn"
                      disabled={downloading === "template-csv"}
                      onClick={() => handleDownloadTemplate("csv")}
                    >
                      <FileText size={15} />
                      <span>CSV (.csv)</span>
                    </Button>
                  </div>
                </div>
              </div>

              {/* Dropzone Upload Card */}
              <div
                style={{
                  padding: "1.25rem",
                  border: "1px solid var(--border)",
                  borderRadius: "var(--radius)",
                  background: "var(--surface)",
                }}
              >
                <h4 style={{ margin: "0 0 0.75rem 0", fontSize: "1rem" }}>
                  2. Upload Completed Spreadsheet
                </h4>

                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={handleDrop}
                  style={{
                    border: "2px dashed var(--border)",
                    borderRadius: "var(--radius)",
                    padding: "2.5rem 1.5rem",
                    textAlign: "center",
                    cursor: "pointer",
                    background: selectedFile
                      ? "var(--primary-subtle, rgba(59, 130, 246, 0.05))"
                      : "transparent",
                    transition: "all 0.15s ease",
                  }}
                  onClick={() => fileInputRef.current?.click()}
                >
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    style={{ display: "none" }}
                    onChange={handleFileChange}
                  />

                  {selectedFile ? (
                    <div>
                      <FileSpreadsheet
                        size={40}
                        style={{ color: "var(--primary)", margin: "0 auto 0.5rem auto" }}
                      />
                      <div style={{ fontWeight: 600, fontSize: "1rem" }}>{selectedFile.name}</div>
                      <div
                        style={{ fontSize: "0.8rem", color: "var(--muted)", marginTop: "0.2rem" }}
                      >
                        {(selectedFile.size / 1024).toFixed(1)} KB — Click or drop to change file
                      </div>
                    </div>
                  ) : (
                    <div>
                      <Upload
                        size={36}
                        style={{ color: "var(--muted)", margin: "0 auto 0.5rem auto" }}
                      />
                      <div style={{ fontWeight: 600, fontSize: "0.95rem" }}>
                        Drop your CSV or Excel file here, or click to browse
                      </div>
                      <div
                        style={{ fontSize: "0.8rem", color: "var(--muted)", marginTop: "0.25rem" }}
                      >
                        Supported formats: .xlsx, .csv (Max 5 MB, up to 1,000 rows)
                      </div>
                    </div>
                  )}
                </div>

                {selectedFile ? (
                  <div
                    style={{
                      marginTop: "1.25rem",
                      display: "flex",
                      justifyContent: "flex-end",
                      gap: "0.75rem",
                    }}
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      className="bulk-modal-btn is-ghost"
                      onClick={() => setSelectedFile(null)}
                      disabled={validating}
                    >
                      Clear
                    </Button>
                    <Button
                      type="button"
                      className="bulk-modal-btn is-primary"
                      onClick={handleValidate}
                      disabled={validating}
                    >
                      {validating ? (
                        "Validating file…"
                      ) : (
                        <>
                          <span>Validate & Preview</span>
                          <ArrowRight size={15} />
                        </>
                      )}
                    </Button>
                  </div>
                ) : null}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
