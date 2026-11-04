import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import { api, getToken } from "../lib/api";
import { readSessionItem, SESSION_ORG_KEY } from "../lib/session-store";
import Button from "./Button";

type AttendanceRowMessage = {
  type: "error" | "warning";
  field?: string;
  message: string;
};

type ValidatedAttendanceRow = {
  rowNumber: number;
  format: "raw_punch" | "daily_summary";
  status: "valid" | "warning" | "error";
  messages: AttendanceRowMessage[];
  employeeNumber?: string;
  employeeName?: string;
  workDate?: string;
  punchTime?: string;
  checkIn?: string | null;
  checkOut?: string | null;
  direction?: "in" | "out" | "unknown";
  deviceSource?: string | null;
  remarks?: string | null;
  raw: Record<string, string>;
};

type ValidationSummary = {
  batchId: string;
  fileName: string;
  format: "raw_punch" | "daily_summary";
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  dateFrom: string | null;
  dateTo: string | null;
  hasLockedPeriodRows: boolean;
  lockedPeriods: Array<{ id: string; name: string; startDate: string; endDate: string }>;
  rows: ValidatedAttendanceRow[];
};

type ImportBatchResult = {
  batchId: string;
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  failedRows: number;
  status: "completed" | "failed";
};

type HistoricalBatch = {
  id: string;
  fileName: string;
  fileSize?: number | null;
  format: "raw_punch" | "daily_summary";
  conflictMode: "skip" | "merge" | "replace";
  status: string;
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  errorRows: number;
  dateFrom: string | null;
  dateTo: string | null;
  createdAt: string;
  completedAt: string | null;
  uploadedBy?: {
    name: string;
    email: string;
  };
};

type Props = {
  open: boolean;
  permissions?: string[];
  onClose: () => void;
  onSuccess: () => void;
};

const downloadFile = async (url: string, filename: string) => {
  const token = getToken();
  const org = readSessionItem(SESSION_ORG_KEY);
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

export default function UploadAttendanceModal({
  open,
  permissions = [],
  onClose,
  onSuccess,
}: Props) {
  const [activeTab, setActiveTab] = useState<"upload" | "history">("upload");
  const [format, setFormat] = useState<"raw_punch" | "daily_summary">("raw_punch");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validating, setValidating] = useState(false);
  const [validationResult, setValidationResult] = useState<ValidationSummary | null>(null);
  const [filterStatus, setFilterStatus] = useState<"all" | "valid" | "warning" | "error">("all");
  const [conflictMode, setConflictMode] = useState<"skip" | "merge" | "replace">("skip");
  const [replaceReason, setReplaceReason] = useState("");
  const [payrollExceptionReason, setPayrollExceptionReason] = useState("");
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState<ImportBatchResult | null>(null);
  const [historyList, setHistoryList] = useState<HistoricalBatch[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const canCorrect = permissions.includes("attendance.correct");
  const canPayrollException = permissions.includes("attendance.payroll_exception");

  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setValidating(false);
      setValidationResult(null);
      setFilterStatus("all");
      setConflictMode("skip");
      setReplaceReason("");
      setPayrollExceptionReason("");
      setImporting(false);
      setImportResult(null);
      setError(null);
      setActiveTab("upload");
      setFormat("raw_punch");
    }
  }, [open]);

  useEffect(() => {
    if (open && activeTab === "history") {
      void loadHistory();
    }
  }, [open, activeTab]);

  const loadHistory = async () => {
    setHistoryLoading(true);
    setError(null);
    try {
      const res = await api<{ success: true; data: HistoricalBatch[] }>(
        "/api/org/attendance/upload/history",
      );
      setHistoryList(res.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load upload history.");
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleDownloadTemplate = async (fileType: "xlsx" | "csv") => {
    setDownloading(`template-${fileType}`);
    try {
      await downloadFile(
        `/api/org/attendance/upload/templates/${format}?fileType=${fileType}`,
        `attendance_${format}_template.${fileType}`,
      );
    } catch {
      setError("Failed to download template. Please try again.");
    } finally {
      setDownloading(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      setValidationResult(null);
      setError(null);
      setImportResult(null);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) {
      const ext = file.name.split(".").pop()?.toLowerCase();
      if (ext === "xlsx" || ext === "xls" || ext === "csv") {
        setSelectedFile(file);
        setValidationResult(null);
        setError(null);
        setImportResult(null);
      } else {
        setError("Please upload an Excel (.xlsx) or CSV (.csv) file.");
      }
    }
  };

  const handleValidate = async () => {
    if (!selectedFile) return;
    setValidating(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      const token = getToken();
      const org = readSessionItem(SESSION_ORG_KEY);

      const res = await fetch(`/api/org/attendance/upload/validate?format=${format}`, {
        method: "POST",
        headers: {
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(org ? { "x-organization-id": org } : {}),
        },
        body: formData,
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || "File validation failed.");
      }
      setValidationResult(json.data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Validation failed. Please check the file.");
    } finally {
      setValidating(false);
    }
  };

  const handleExecuteImport = async () => {
    if (!validationResult?.batchId) return;

    if (conflictMode === "replace") {
      if (!canCorrect) {
        setError("You need 'attendance.correct' permission to use the Replace conflict option.");
        return;
      }
      if (!replaceReason.trim()) {
        setError("Please enter a reason when selecting Replace existing attendance.");
        return;
      }
    }

    setImporting(true);
    setError(null);
    try {
      const res = await api<{ success: true; data: ImportBatchResult }>(
        "/api/org/attendance/upload/import",
        {
          method: "POST",
          body: JSON.stringify({
            batchId: validationResult.batchId,
            conflictMode,
            reason: conflictMode === "replace" ? replaceReason.trim() : null,
            payrollExceptionReason: payrollExceptionReason.trim() || null,
          }),
        },
      );
      setImportResult(res.data);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Import execution failed.");
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadErrors = async (batchId: string, fileType: "csv" | "xlsx" = "csv") => {
    setDownloading(`errors-${batchId}`);
    try {
      await downloadFile(
        `/api/org/attendance/upload/batches/${batchId}/errors?fileType=${fileType}`,
        `attendance_errors_${batchId}.${fileType}`,
      );
    } catch {
      setError("Failed to download error report.");
    } finally {
      setDownloading(null);
    }
  };

  const filteredRows = useMemo(() => {
    if (!validationResult) return [];
    if (filterStatus === "all") return validationResult.rows;
    return validationResult.rows.filter((r) => r.status === filterStatus);
  }, [validationResult, filterStatus]);

  if (!open) return null;

  return (
    <div className="guide-overlay" role="presentation" onClick={onClose}>
      <div
        className="guide-modal guide-modal-wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="attendance-upload-title"
        style={{
          width: "min(72rem, 96vw)",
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
              <Clock size={20} />
            </div>
            <div>
              <h2 id="attendance-upload-title" style={{ margin: 0, fontSize: "1.25rem" }}>
                Attendance Data Upload & Ingestion
              </h2>
              <p className="hint" style={{ margin: "0.2rem 0 0 0", fontSize: "0.85rem" }}>
                Upload external biometric punch logs or daily summaries to synchronize attendance.
              </p>
            </div>
          </div>
          <button type="button" className="guide-modal-close" aria-label="Close" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        {/* Tab Navigation */}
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

        {/* Error Alert */}
        {error && (
          <div
            style={{
              padding: "0.75rem 1rem",
              background: "rgba(239, 68, 68, 0.1)",
              border: "1px solid rgba(239, 68, 68, 0.3)",
              borderRadius: "var(--radius)",
              color: "var(--danger, #ef4444)",
              fontSize: "0.875rem",
              marginBottom: "1rem",
              display: "flex",
              alignItems: "center",
              gap: "0.5rem",
            }}
          >
            <AlertCircle size={16} />
            <span>{error}</span>
          </div>
        )}

        {/* Scrollable Content Body */}
        <div style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
          {activeTab === "upload" ? (
            <>
              {importResult ? (
                /* Import Success View */
                <div
                  style={{
                    padding: "2rem",
                    textAlign: "center",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: "1rem",
                  }}
                >
                  <div
                    style={{
                      width: "4rem",
                      height: "4rem",
                      borderRadius: "50%",
                      background: "rgba(34, 197, 94, 0.1)",
                      color: "var(--success, #22c55e)",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <CheckCircle2 size={36} />
                  </div>
                  <h3 style={{ margin: 0, fontSize: "1.35rem" }}>
                    Attendance Ingested Successfully!
                  </h3>
                  <p style={{ margin: 0, color: "var(--muted)", maxWidth: "32rem" }}>
                    The attendance engine has processed the records and recalculated daily statuses
                    including working hours, late marks, leaves, and weekly offs.
                  </p>

                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(3, 1fr)",
                      gap: "1rem",
                      width: "100%",
                      maxWidth: "32rem",
                      marginTop: "0.5rem",
                    }}
                  >
                    <div
                      style={{
                        padding: "1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "1.5rem",
                          fontWeight: 700,
                          color: "var(--success, #22c55e)",
                        }}
                      >
                        {importResult.importedRows}
                      </div>
                      <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>Rows Imported</div>
                    </div>
                    <div
                      style={{
                        padding: "1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "1.5rem",
                          fontWeight: 700,
                          color: "var(--amber, #f59e0b)",
                        }}
                      >
                        {importResult.skippedRows}
                      </div>
                      <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>Rows Skipped</div>
                    </div>
                    <div
                      style={{
                        padding: "1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "1.5rem",
                          fontWeight: 700,
                          color: "var(--danger, #ef4444)",
                        }}
                      >
                        {importResult.failedRows}
                      </div>
                      <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>Failed Rows</div>
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: "0.75rem", marginTop: "1rem" }}>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setImportResult(null);
                        setValidationResult(null);
                        setSelectedFile(null);
                      }}
                    >
                      Upload Another File
                    </Button>
                    <Button type="button" variant="primary" onClick={onClose}>
                      View Attendance Tracker
                    </Button>
                  </div>
                </div>
              ) : !validationResult ? (
                /* Step 1 & 2: Select Format, Download Template & Upload */
                <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
                  {/* Step 1: Format Selection */}
                  <div>
                    <h3 style={{ fontSize: "1rem", margin: "0 0 0.35rem 0" }}>
                      1. Select Upload Format
                    </h3>
                    <p
                      className="hint"
                      style={{ margin: "0 0 0.6rem 0", fontSize: "0.85rem", color: "var(--muted)" }}
                    >
                      Choose between biometric raw punches or consolidated daily summaries.
                    </p>

                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr 1fr",
                        gap: "0.75rem",
                      }}
                    >
                      <label
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.3rem",
                          padding: "0.75rem 1rem",
                          border:
                            format === "raw_punch"
                              ? "2px solid var(--primary)"
                              : "1px solid var(--border)",
                          background:
                            format === "raw_punch"
                              ? "var(--primary-subtle, rgba(59, 130, 246, 0.05))"
                              : "var(--surface)",
                          borderRadius: "var(--radius)",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          <input
                            type="radio"
                            name="format"
                            value="raw_punch"
                            checked={format === "raw_punch"}
                            onChange={() => setFormat("raw_punch")}
                          />
                          <strong style={{ fontSize: "0.95rem" }}>Format A: Raw Punch Log</strong>
                        </div>
                        <span
                          style={{
                            fontSize: "0.8rem",
                            color: "var(--muted)",
                            paddingLeft: "1.5rem",
                          }}
                        >
                          One row per punch (IN/OUT), as exported by biometric devices and access
                          turnstiles. System automatically pairs punches into segments.
                        </span>
                      </label>

                      <label
                        style={{
                          display: "flex",
                          flexDirection: "column",
                          gap: "0.3rem",
                          padding: "0.75rem 1rem",
                          border:
                            format === "daily_summary"
                              ? "2px solid var(--primary)"
                              : "1px solid var(--border)",
                          background:
                            format === "daily_summary"
                              ? "var(--primary-subtle, rgba(59, 130, 246, 0.05))"
                              : "var(--surface)",
                          borderRadius: "var(--radius)",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          <input
                            type="radio"
                            name="format"
                            value="daily_summary"
                            checked={format === "daily_summary"}
                            onChange={() => setFormat("daily_summary")}
                          />
                          <strong style={{ fontSize: "0.95rem" }}>Format B: Daily Summary</strong>
                        </div>
                        <span
                          style={{
                            fontSize: "0.8rem",
                            color: "var(--muted)",
                            paddingLeft: "1.5rem",
                          }}
                        >
                          One row per employee per day with Check In and Check Out times. Ideal for
                          timesheets, branch register logs, and legacy imports.
                        </span>
                      </label>
                    </div>
                  </div>

                  {/* Step 2: Download Template */}
                  <div>
                    <h3 style={{ fontSize: "1rem", margin: "0 0 0.35rem 0" }}>
                      2. Download Standard Template
                    </h3>
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        padding: "0.75rem 1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div>
                        <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>
                          {format === "raw_punch"
                            ? "Raw Punch Log Template"
                            : "Daily Summary Template"}
                        </div>
                        <div style={{ fontSize: "0.8rem", color: "var(--muted)" }}>
                          Includes active employee IDs, shift schedules, and format instructions.
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: "0.5rem" }}>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => void handleDownloadTemplate("xlsx")}
                          disabled={Boolean(downloading)}
                        >
                          <FileSpreadsheet size={15} style={{ marginRight: "0.4rem" }} />
                          Excel (.xlsx)
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => void handleDownloadTemplate("csv")}
                          disabled={Boolean(downloading)}
                        >
                          <FileText size={15} style={{ marginRight: "0.4rem" }} />
                          CSV (.csv)
                        </Button>
                      </div>
                    </div>
                  </div>

                  {/* Step 3: Upload File */}
                  <div>
                    <h3 style={{ fontSize: "1rem", margin: "0 0 0.35rem 0" }}>
                      3. Upload Completed File
                    </h3>
                    <div
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={handleDrop}
                      onClick={() => fileInputRef.current?.click()}
                      style={{
                        border: "2px dashed var(--border)",
                        borderRadius: "var(--radius)",
                        padding: "1.75rem 1.25rem",
                        textAlign: "center",
                        cursor: "pointer",
                        background: selectedFile
                          ? "var(--primary-subtle, rgba(59, 130, 246, 0.05))"
                          : "var(--surface)",
                        transition: "border-color 0.15s ease",
                      }}
                    >
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        style={{ display: "none" }}
                        onChange={handleFileChange}
                      />
                      <div
                        style={{
                          width: "2.5rem",
                          height: "2.5rem",
                          borderRadius: "50%",
                          background: "var(--primary-subtle, rgba(59, 130, 246, 0.1))",
                          color: "var(--primary)",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          marginBottom: "0.5rem",
                        }}
                      >
                        <Upload size={20} />
                      </div>
                      {selectedFile ? (
                        <div>
                          <div style={{ fontWeight: 600, fontSize: "0.95rem" }}>
                            {selectedFile.name}
                          </div>
                          <div
                            style={{
                              fontSize: "0.8rem",
                              color: "var(--muted)",
                              marginTop: "0.25rem",
                            }}
                          >
                            {(selectedFile.size / 1024).toFixed(1)} KB — Click or drop another file
                            to replace
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div style={{ fontWeight: 600, fontSize: "0.95rem" }}>
                            Drag and drop your attendance file here, or browse
                          </div>
                          <div
                            style={{
                              fontSize: "0.8rem",
                              color: "var(--muted)",
                              marginTop: "0.35rem",
                            }}
                          >
                            Supports .xlsx and .csv files up to 10 MB (up to 50,000 punches).
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                /* Step 4: Preview, Conflict Selection & Import Confirmation */
                <div style={{ display: "flex", flexDirection: "column", gap: "1.25rem" }}>
                  {/* File & Batch Header */}
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "0.75rem 1rem",
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--radius)",
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: "0.95rem" }}>{validationResult.fileName}</strong>
                      <span
                        style={{
                          marginLeft: "0.75rem",
                          fontSize: "0.8rem",
                          color: "var(--muted)",
                        }}
                      >
                        Format:{" "}
                        {validationResult.format === "raw_punch"
                          ? "Raw Punch Log"
                          : "Daily Summary"}{" "}
                        • Date range: {validationResult.dateFrom || "—"} to{" "}
                        {validationResult.dateTo || "—"}
                      </span>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setValidationResult(null);
                        setSelectedFile(null);
                      }}
                    >
                      <RotateCcw size={14} style={{ marginRight: "0.35rem" }} /> Upload Different
                      File
                    </Button>
                  </div>

                  {/* Stat Cards */}
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(4, 1fr)",
                      gap: "0.75rem",
                    }}
                  >
                    <div
                      style={{
                        padding: "0.75rem 1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div style={{ fontSize: "1.4rem", fontWeight: 700 }}>
                        {validationResult.totalRows}
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>Total Rows</div>
                    </div>
                    <div
                      style={{
                        padding: "0.75rem 1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "1.4rem",
                          fontWeight: 700,
                          color: "var(--success, #22c55e)",
                        }}
                      >
                        {validationResult.validRows}
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>Valid Rows</div>
                    </div>
                    <div
                      style={{
                        padding: "0.75rem 1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "1.4rem",
                          fontWeight: 700,
                          color: "var(--amber, #f59e0b)",
                        }}
                      >
                        {validationResult.warningRows}
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>Warnings</div>
                    </div>
                    <div
                      style={{
                        padding: "0.75rem 1rem",
                        background: "var(--surface)",
                        border: "1px solid var(--border)",
                        borderRadius: "var(--radius)",
                      }}
                    >
                      <div
                        style={{
                          fontSize: "1.4rem",
                          fontWeight: 700,
                          color: "var(--danger, #ef4444)",
                        }}
                      >
                        {validationResult.errorRows}
                      </div>
                      <div style={{ fontSize: "0.75rem", color: "var(--muted)" }}>Error Rows</div>
                    </div>
                  </div>

                  {/* Filter Pills */}
                  <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                    <span
                      style={{ fontSize: "0.8rem", color: "var(--muted)", marginRight: "0.25rem" }}
                    >
                      Show:
                    </span>
                    {(["all", "valid", "warning", "error"] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        style={{
                          padding: "0.25rem 0.65rem",
                          fontSize: "0.75rem",
                          borderRadius: "1rem",
                          border:
                            filterStatus === st
                              ? "1px solid var(--primary)"
                              : "1px solid var(--border)",
                          background: filterStatus === st ? "var(--primary)" : "var(--surface)",
                          color: filterStatus === st ? "#fff" : "var(--foreground)",
                          cursor: "pointer",
                          textTransform: "capitalize",
                        }}
                        onClick={() => setFilterStatus(st)}
                      >
                        {st} (
                        {st === "all"
                          ? validationResult.totalRows
                          : st === "valid"
                            ? validationResult.validRows
                            : st === "warning"
                              ? validationResult.warningRows
                              : validationResult.errorRows}
                        )
                      </button>
                    ))}
                  </div>

                  {/* Preview Table */}
                  <div
                    className="att-upload-preview-wrap"
                    style={{
                      maxHeight: "18rem",
                      overflowY: "auto",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--radius)",
                    }}
                  >
                    <table
                      style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.825rem" }}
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
                            textAlign: "left",
                          }}
                        >
                          <th
                            style={{
                              padding: "0.65rem 0.85rem",
                              width: "3.5rem",
                              whiteSpace: "nowrap",
                              color: "var(--muted)",
                              fontWeight: 600,
                            }}
                          >
                            #
                          </th>
                          <th
                            style={{
                              padding: "0.65rem 0.85rem",
                              whiteSpace: "nowrap",
                              fontWeight: 600,
                            }}
                          >
                            Employee ID
                          </th>
                          <th
                            style={{
                              padding: "0.65rem 0.85rem",
                              whiteSpace: "nowrap",
                              fontWeight: 600,
                            }}
                          >
                            Name
                          </th>
                          <th
                            style={{
                              padding: "0.65rem 0.85rem",
                              whiteSpace: "nowrap",
                              fontWeight: 600,
                            }}
                          >
                            Date
                          </th>
                          {validationResult.format === "raw_punch" ? (
                            <>
                              <th
                                style={{
                                  padding: "0.65rem 0.85rem",
                                  whiteSpace: "nowrap",
                                  fontWeight: 600,
                                }}
                              >
                                Punch Time
                              </th>
                              <th
                                style={{
                                  padding: "0.65rem 0.85rem",
                                  whiteSpace: "nowrap",
                                  fontWeight: 600,
                                }}
                              >
                                Direction
                              </th>
                            </>
                          ) : (
                            <>
                              <th
                                style={{
                                  padding: "0.65rem 0.85rem",
                                  whiteSpace: "nowrap",
                                  fontWeight: 600,
                                }}
                              >
                                Check In
                              </th>
                              <th
                                style={{
                                  padding: "0.65rem 0.85rem",
                                  whiteSpace: "nowrap",
                                  fontWeight: 600,
                                }}
                              >
                                Check Out
                              </th>
                            </>
                          )}
                          <th
                            style={{
                              padding: "0.65rem 0.85rem",
                              width: "6.5rem",
                              whiteSpace: "nowrap",
                              fontWeight: 600,
                            }}
                          >
                            Status
                          </th>
                          <th
                            style={{
                              padding: "0.65rem 0.85rem",
                              minWidth: "15rem",
                              fontWeight: 600,
                            }}
                          >
                            Details
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredRows.length === 0 ? (
                          <tr>
                            <td
                              colSpan={7}
                              style={{
                                padding: "2.5rem 1rem",
                                textAlign: "center",
                                color: "var(--muted)",
                              }}
                            >
                              No rows match the selected filter.
                            </td>
                          </tr>
                        ) : (
                          filteredRows.slice(0, 100).map((row) => {
                            const punch = row as ValidatedAttendanceRow & {
                              punchTime?: string;
                              direction?: string;
                            };
                            return (
                              <tr
                                key={row.rowNumber}
                                style={{
                                  borderBottom: "1px solid var(--border)",
                                  background:
                                    row.status === "error"
                                      ? "rgba(239, 68, 68, 0.04)"
                                      : row.status === "warning"
                                        ? "rgba(245, 158, 11, 0.04)"
                                        : "transparent",
                                  transition: "background 0.12s ease",
                                }}
                              >
                                <td
                                  style={{
                                    padding: "0.6rem 0.85rem",
                                    color: "var(--muted)",
                                    whiteSpace: "nowrap",
                                    verticalAlign: "middle",
                                  }}
                                >
                                  {row.rowNumber}
                                </td>
                                <td
                                  style={{
                                    padding: "0.6rem 0.85rem",
                                    fontWeight: 600,
                                    whiteSpace: "nowrap",
                                    verticalAlign: "middle",
                                  }}
                                >
                                  {row.employeeNumber || "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "0.6rem 0.85rem",
                                    fontWeight: 500,
                                    whiteSpace: "nowrap",
                                    verticalAlign: "middle",
                                  }}
                                >
                                  {row.employeeName || "—"}
                                </td>
                                <td
                                  style={{
                                    padding: "0.6rem 0.85rem",
                                    whiteSpace: "nowrap",
                                    verticalAlign: "middle",
                                  }}
                                >
                                  {row.workDate || "—"}
                                </td>
                                {validationResult.format === "raw_punch" ? (
                                  <>
                                    <td
                                      style={{
                                        padding: "0.6rem 0.85rem",
                                        whiteSpace: "nowrap",
                                        verticalAlign: "middle",
                                      }}
                                    >
                                      {punch.punchTime || "—"}
                                    </td>
                                    <td
                                      style={{
                                        padding: "0.6rem 0.85rem",
                                        whiteSpace: "nowrap",
                                        verticalAlign: "middle",
                                      }}
                                    >
                                      {punch.direction ? punch.direction.toUpperCase() : "AUTO"}
                                    </td>
                                  </>
                                ) : (
                                  <>
                                    <td
                                      style={{
                                        padding: "0.6rem 0.85rem",
                                        whiteSpace: "nowrap",
                                        verticalAlign: "middle",
                                      }}
                                    >
                                      {row.checkIn || "—"}
                                    </td>
                                    <td
                                      style={{
                                        padding: "0.6rem 0.85rem",
                                        whiteSpace: "nowrap",
                                        verticalAlign: "middle",
                                      }}
                                    >
                                      {row.checkOut || "—"}
                                    </td>
                                  </>
                                )}
                                <td
                                  style={{
                                    padding: "0.6rem 0.85rem",
                                    whiteSpace: "nowrap",
                                    verticalAlign: "middle",
                                  }}
                                >
                                  <span
                                    style={{
                                      padding: "0.2rem 0.5rem",
                                      borderRadius: "4px",
                                      fontSize: "0.72rem",
                                      fontWeight: 650,
                                      letterSpacing: "0.02em",
                                      background:
                                        row.status === "valid"
                                          ? "rgba(34, 197, 94, 0.15)"
                                          : row.status === "warning"
                                            ? "rgba(245, 158, 11, 0.15)"
                                            : "rgba(239, 68, 68, 0.15)",
                                      color:
                                        row.status === "valid"
                                          ? "#16a34a"
                                          : row.status === "warning"
                                            ? "#d97706"
                                            : "#dc2626",
                                    }}
                                  >
                                    {row.status.toUpperCase()}
                                  </span>
                                </td>
                                <td
                                  style={{
                                    padding: "0.6rem 0.85rem",
                                    minWidth: "15rem",
                                    verticalAlign: "middle",
                                    color: row.messages.length ? "inherit" : "var(--muted)",
                                  }}
                                >
                                  {row.messages.length ? (
                                    row.messages.map((m, idx) => (
                                      <div
                                        key={idx}
                                        style={{
                                          color:
                                            m.type === "error"
                                              ? "var(--danger, #ef4444)"
                                              : "var(--amber, #f59e0b)",
                                          fontSize: "0.75rem",
                                          lineHeight: 1.45,
                                        }}
                                      >
                                        • {m.message}
                                      </div>
                                    ))
                                  ) : (
                                    <span style={{ color: "#16a34a", fontWeight: 500 }}>Valid</span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Conflict Handling Selection (Section 9) */}
                  <div
                    style={{
                      padding: "1rem",
                      background: "var(--surface)",
                      border: "1px solid var(--border)",
                      borderRadius: "var(--radius)",
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.75rem",
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: "0.9rem" }}>
                      Conflict Handling for Existing Days
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "repeat(3, 1fr)",
                        gap: "0.75rem",
                      }}
                    >
                      <label
                        style={{
                          padding: "0.75rem",
                          border:
                            conflictMode === "skip"
                              ? "2px solid var(--primary)"
                              : "1px solid var(--border)",
                          borderRadius: "var(--radius)",
                          cursor: "pointer",
                          background:
                            conflictMode === "skip"
                              ? "var(--primary-subtle, rgba(59, 130, 246, 0.05))"
                              : "transparent",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          <input
                            type="radio"
                            name="conflictMode"
                            value="skip"
                            checked={conflictMode === "skip"}
                            onChange={() => setConflictMode("skip")}
                          />
                          <strong style={{ fontSize: "0.85rem" }}>Skip existing days</strong>
                        </div>
                        <p
                          style={{
                            margin: "0.35rem 0 0 1.4rem",
                            fontSize: "0.75rem",
                            color: "var(--muted)",
                          }}
                        >
                          Keep existing attendance records intact. New records are only created for
                          days with no prior attendance.
                        </p>
                      </label>

                      <label
                        style={{
                          padding: "0.75rem",
                          border:
                            conflictMode === "merge"
                              ? "2px solid var(--primary)"
                              : "1px solid var(--border)",
                          borderRadius: "var(--radius)",
                          cursor: "pointer",
                          background:
                            conflictMode === "merge"
                              ? "var(--primary-subtle, rgba(59, 130, 246, 0.05))"
                              : "transparent",
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          <input
                            type="radio"
                            name="conflictMode"
                            value="merge"
                            checked={conflictMode === "merge"}
                            onChange={() => setConflictMode("merge")}
                          />
                          <strong style={{ fontSize: "0.85rem" }}>Merge punches</strong>
                        </div>
                        <p
                          style={{
                            margin: "0.35rem 0 0 1.4rem",
                            fontSize: "0.75rem",
                            color: "var(--muted)",
                          }}
                        >
                          Combine uploaded punches with existing days and recalculate segments. Days
                          with manual corrections or approved regularization are protected.
                        </p>
                      </label>

                      <label
                        style={{
                          padding: "0.75rem",
                          border:
                            conflictMode === "replace"
                              ? "2px solid var(--primary)"
                              : "1px solid var(--border)",
                          borderRadius: "var(--radius)",
                          cursor: "pointer",
                          background:
                            conflictMode === "replace"
                              ? "var(--primary-subtle, rgba(59, 130, 246, 0.05))"
                              : "transparent",
                          opacity: canCorrect ? 1 : 0.6,
                        }}
                      >
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                          <input
                            type="radio"
                            name="conflictMode"
                            value="replace"
                            checked={conflictMode === "replace"}
                            onChange={() => setConflictMode("replace")}
                            disabled={!canCorrect}
                          />
                          <strong style={{ fontSize: "0.85rem" }}>Replace attendance</strong>
                        </div>
                        <p
                          style={{
                            margin: "0.35rem 0 0 1.4rem",
                            fontSize: "0.75rem",
                            color: "var(--muted)",
                          }}
                        >
                          Replace existing records with uploaded data. Writes correction history.
                          {!canCorrect && " (Requires Direct Corrections permission)"}
                        </p>
                      </label>
                    </div>

                    {conflictMode === "replace" && (
                      <div style={{ marginTop: "0.25rem" }}>
                        <label style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                          Reason for Replacement (Required for Audit History):
                        </label>
                        <input
                          type="text"
                          placeholder="e.g., Biometric sync backfill, shift reassignment correction"
                          value={replaceReason}
                          onChange={(e) => setReplaceReason(e.target.value)}
                          style={{
                            width: "100%",
                            padding: "0.5rem 0.75rem",
                            marginTop: "0.25rem",
                            border: "1px solid var(--border)",
                            borderRadius: "var(--radius)",
                            fontSize: "0.85rem",
                          }}
                        />
                      </div>
                    )}
                  </div>

                  {/* Locked Payroll Period Warning */}
                  {validationResult.hasLockedPeriodRows && (
                    <div
                      style={{
                        padding: "0.75rem 1rem",
                        background: "rgba(245, 158, 11, 0.08)",
                        border: "1px solid rgba(245, 158, 11, 0.3)",
                        borderRadius: "var(--radius)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "0.4rem",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: "0.5rem",
                          color: "var(--amber, #f59e0b)",
                          fontWeight: 600,
                          fontSize: "0.85rem",
                        }}
                      >
                        <Lock size={15} />
                        <span>Some rows fall into a locked payroll period.</span>
                      </div>
                      <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--muted)" }}>
                        {canPayrollException
                          ? "You have Payroll Cutoff Override permissions. To include locked period rows, provide a reason below."
                          : "Locked period rows cannot be imported without payroll override permissions."}
                      </p>
                      {canPayrollException && (
                        <input
                          type="text"
                          placeholder="Reason for overriding payroll locked period..."
                          value={payrollExceptionReason}
                          onChange={(e) => setPayrollExceptionReason(e.target.value)}
                          style={{
                            width: "100%",
                            padding: "0.4rem 0.65rem",
                            border: "1px solid var(--border)",
                            borderRadius: "var(--radius)",
                            fontSize: "0.8rem",
                            marginTop: "0.25rem",
                          }}
                        />
                      )}
                    </div>
                  )}

                  {/* Actions Footer */}
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      borderTop: "1px solid var(--border)",
                      paddingTop: "1rem",
                    }}
                  >
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        setValidationResult(null);
                        setSelectedFile(null);
                      }}
                    >
                      Back to Upload
                    </Button>

                    <div style={{ display: "flex", gap: "0.75rem" }}>
                      <Button
                        type="button"
                        variant="primary"
                        disabled={
                          importing ||
                          (validationResult.validRows === 0 &&
                            validationResult.warningRows === 0) ||
                          (conflictMode === "replace" && (!canCorrect || !replaceReason.trim()))
                        }
                        onClick={() => void handleExecuteImport()}
                      >
                        {importing ? (
                          <>Ingesting Attendance Data...</>
                        ) : (
                          <>
                            Confirm & Ingest Attendance (
                            {validationResult.validRows + validationResult.warningRows} Rows)
                          </>
                        )}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* Tab 2: Historical Batches */
            <div style={{ display: "flex", flexDirection: "column", gap: "1rem" }}>
              {historyLoading ? (
                <div style={{ padding: "2rem", textAlign: "center", color: "var(--muted)" }}>
                  Loading import history...
                </div>
              ) : historyList.length === 0 ? (
                <div style={{ padding: "3rem 1rem", textAlign: "center", color: "var(--muted)" }}>
                  <History size={32} style={{ margin: "0 auto 0.75rem auto", opacity: 0.5 }} />
                  <div>No historical attendance imports yet.</div>
                </div>
              ) : (
                <div
                  className="att-upload-history-wrap"
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: "var(--radius)",
                    maxHeight: "18.5rem",
                    overflow: "auto",
                  }}
                >
                  <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.85rem" }}>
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
                          textAlign: "left",
                        }}
                      >
                        <th style={{ padding: "0.75rem 1rem" }}>Date</th>
                        <th style={{ padding: "0.75rem 1rem" }}>File Name</th>
                        <th style={{ padding: "0.75rem 1rem" }}>Format</th>
                        <th style={{ padding: "0.75rem 1rem" }}>Conflict Mode</th>
                        <th style={{ padding: "0.75rem 1rem" }}>Stats</th>
                        <th style={{ padding: "0.75rem 1rem" }}>Status</th>
                        <th style={{ padding: "0.75rem 1rem" }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyList.map((batch) => {
                        const isCompleted = batch.status === "completed";
                        return (
                          <tr
                            key={batch.id}
                            style={{
                              borderBottom: isCompleted
                                ? "2px solid rgba(16, 185, 129, 0.35)"
                                : "1px solid var(--border)",
                              background: isCompleted ? "rgba(16, 185, 129, 0.05)" : "transparent",
                              transition: "background 0.15s ease",
                            }}
                          >
                            <td
                              style={{
                                padding: isCompleted ? "1.15rem 1rem" : "0.85rem 1rem",
                                verticalAlign: "middle",
                                fontWeight: isCompleted ? 600 : 400,
                                borderLeft: isCompleted
                                  ? "3px solid rgb(16, 185, 129)"
                                  : "3px solid transparent",
                              }}
                            >
                              {new Date(batch.createdAt).toLocaleDateString("en-GB", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })}{" "}
                              {new Date(batch.createdAt).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </td>
                            <td
                              style={{
                                padding: isCompleted ? "1.15rem 1rem" : "0.85rem 1rem",
                                verticalAlign: "middle",
                                fontWeight: 500,
                              }}
                            >
                              {batch.fileName}
                            </td>
                            <td
                              style={{
                                padding: isCompleted ? "1.15rem 1rem" : "0.85rem 1rem",
                                verticalAlign: "middle",
                              }}
                            >
                              <span
                                style={{
                                  padding: "0.2rem 0.5rem",
                                  borderRadius: "4px",
                                  fontSize: "0.75rem",
                                  background: "var(--surface-muted, rgba(0,0,0,0.04))",
                                  border: "1px solid var(--border)",
                                }}
                              >
                                {batch.format === "raw_punch" ? "Raw Punch" : "Daily Summary"}
                              </span>
                            </td>
                            <td
                              style={{
                                padding: isCompleted ? "1.15rem 1rem" : "0.85rem 1rem",
                                verticalAlign: "middle",
                                textTransform: "capitalize",
                              }}
                            >
                              {batch.conflictMode}
                            </td>
                            <td
                              style={{
                                padding: isCompleted ? "1.15rem 1rem" : "0.85rem 1rem",
                                verticalAlign: "middle",
                              }}
                            >
                              <strong style={{ color: "var(--success, #16a34a)" }}>
                                {batch.importedRows}
                              </strong>{" "}
                              / {batch.totalRows}
                              {batch.errorRows > 0 ? (
                                <span
                                  style={{ color: "var(--danger, #ef4444)", marginLeft: "0.4rem" }}
                                >
                                  ({batch.errorRows} errors)
                                </span>
                              ) : null}
                            </td>
                            <td
                              style={{
                                padding: isCompleted ? "1.15rem 1rem" : "0.85rem 1rem",
                                verticalAlign: "middle",
                              }}
                            >
                              <span
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "0.3rem",
                                  padding: isCompleted ? "0.25rem 0.65rem" : "0.2rem 0.5rem",
                                  borderRadius: "4px",
                                  fontSize: "0.75rem",
                                  fontWeight: 650,
                                  background: isCompleted
                                    ? "rgba(16, 185, 129, 0.15)"
                                    : batch.status === "importing"
                                      ? "rgba(59, 130, 246, 0.15)"
                                      : "rgba(239, 68, 68, 0.15)",
                                  color: isCompleted
                                    ? "#16a34a"
                                    : batch.status === "importing"
                                      ? "#2563eb"
                                      : "#dc2626",
                                  textTransform: "capitalize",
                                }}
                              >
                                {isCompleted ? <CheckCircle2 size={12} strokeWidth={2.5} /> : null}
                                {batch.status}
                              </span>
                            </td>
                            <td
                              style={{
                                padding: isCompleted ? "1.15rem 1rem" : "0.85rem 1rem",
                                verticalAlign: "middle",
                              }}
                            >
                              {batch.errorRows > 0 ? (
                                <button
                                  type="button"
                                  style={{
                                    display: "inline-flex",
                                    alignItems: "center",
                                    gap: "0.3rem",
                                    fontSize: "0.75rem",
                                    padding: "0.3rem 0.6rem",
                                    border: "1px solid var(--border)",
                                    borderRadius: "var(--radius)",
                                    background: "transparent",
                                    cursor: "pointer",
                                  }}
                                  onClick={() => void handleDownloadErrors(batch.id)}
                                  disabled={downloading === `errors-${batch.id}`}
                                >
                                  <Download size={13} />
                                  {downloading === `errors-${batch.id}`
                                    ? "Downloading..."
                                    : "Errors"}
                                </button>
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
                </div>
              )}
            </div>
          )}
        </div>

        {/* Pinned Footer for Upload Step */}
        {activeTab === "upload" && !importResult && !validationResult ? (
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              gap: "0.75rem",
              paddingTop: "1rem",
              marginTop: "0.75rem",
              borderTop: "1px solid var(--border)",
              flexShrink: 0,
            }}
          >
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={!selectedFile || validating}
              onClick={() => void handleValidate()}
            >
              {validating ? (
                <>Validating spreadsheet...</>
              ) : (
                <>
                  Validate & Preview <ArrowRight size={15} style={{ marginLeft: "0.4rem" }} />
                </>
              )}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
