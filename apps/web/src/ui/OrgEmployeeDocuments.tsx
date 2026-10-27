import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Download,
  Eye,
  FileCheck,
  FileText,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { getToken } from "../lib/auth";
import { readStoredOrganizationId } from "../lib/org-routes";
import { useAppSnackbar } from "../lib/app-snackbar";
import { displayDate, displayLabel, EMPTY_VALUE } from "../lib/profile-display";
import type { EmployeeDocument, EmployeeDocumentType } from "../lib/types";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import SettingsFold from "../ui/SettingsFold";

const downloadName = (row: EmployeeDocument) => {
  const ext = row.fileName.includes(".") ? row.fileName.slice(row.fileName.lastIndexOf(".")) : "";
  return `${row.title}${ext}`;
};

const authHeaders = () => {
  const token = getToken();
  const orgId = readStoredOrganizationId();
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (orgId) {
    headers["x-organization-id"] = orgId;
  }
  return headers;
};

const canPreview = (mime: string) => mime.startsWith("image/") || mime === "application/pdf";

const REQUIRED_DOCUMENT_TYPES = [
  { key: "id_proof", label: "ID proof", hasExpiry: true },
  { key: "education_certificate", label: "Education certificate", hasExpiry: false },
] as const;

const OTHER_DOCUMENT_TYPE_KEYS = new Set(["id_proof", "education_certificate"]);

export default function OrgEmployeeDocuments({
  userId,
  canEdit,
  canUpload,
  canDelete,
  canVerify: canVerifyProp,
  endpointBase,
  nested = false,
  typesEndpoint = "/api/org/employees/document-types",
  initialTypes,
  showToolbar: _showToolbar = true,
  emptyLabel,
  onBindUpload,
  onDocumentsChange,
}: {
  userId?: string;
  canEdit: boolean;
  canUpload?: boolean;
  canDelete?: boolean;
  canVerify?: boolean;
  endpointBase?: string;
  nested?: boolean;
  typesEndpoint?: string;
  initialTypes?: EmployeeDocumentType[];
  showToolbar?: boolean;
  emptyLabel?: string;
  onBindUpload?: (open: () => void) => void;
  onDocumentsChange?: (documents: EmployeeDocument[]) => void;
}) {
  const allowUpload = canUpload ?? canEdit;
  const allowDelete = canDelete ?? canEdit;
  const allowVerify = canVerifyProp ?? (canEdit && !endpointBase);
  const base = endpointBase || `/api/org/employees/${userId}/documents`;
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [documentTypes, setDocumentTypes] = useState<EmployeeDocumentType[]>(initialTypes ?? []);
  const [documentType, setDocumentType] = useState("other");
  const [title, setTitle] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const expiryEnabled = documentTypes.find((type) => type.key === documentType)?.hasExpiry === true;
  const [files, setFiles] = useState<File[]>([]);
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
  const [idFile, setIdFile] = useState<File | null>(null);
  const [idExpiry, setIdExpiry] = useState("");
  const [educationFile, setEducationFile] = useState<File | null>(null);
  const [requiredUploading, setRequiredUploading] = useState<string | null>(null);
  const [educationVisible, setEducationVisible] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [pendingRejectId, setPendingRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [deciding, setDeciding] = useState(false);

  const publishDocuments = (rows: EmployeeDocument[]) => {
    setDocuments(rows);
    onDocumentsChange?.(rows);
  };

  const decide = async (documentId: string, decision: "approved" | "rejected", reason?: string) => {
    setDeciding(true);
    try {
      await api(`${base}/${documentId}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision, reason }),
      });
      showSuccess(decision === "approved" ? "Document approved." : "Document rejected.");
      await load();
      if (decision === "rejected") {
        setPendingRejectId(null);
        setRejectReason("");
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update this document.");
    } finally {
      setDeciding(false);
    }
  };

  const load = async () => {
    const body = await api<{ success: true; data: EmployeeDocument[] }>(base);
    publishDocuments(body.data);
  };

  useEffect(() => {
    setLoading(true);
    const typesPromise =
      initialTypes !== undefined
        ? Promise.resolve()
        : api<{ success: true; data: EmployeeDocumentType[] }>(typesEndpoint).then((body) =>
            setDocumentTypes(body.data),
          );
    void Promise.all([load(), typesPromise])
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load documents."))
      .finally(() => setLoading(false));
  }, [base, typesEndpoint, showError, initialTypes?.length]);

  const resetUploadForm = () => {
    setDocumentType("other");
    setTitle("");
    setExpiresOn("");
    setFiles([]);
  };

  const openUpload = (nextDocumentType = "other") => {
    resetUploadForm();
    setDocumentType(nextDocumentType);
    setUploadOpen(true);
  };

  useEffect(() => {
    onBindUpload?.(openUpload);
  }, [onBindUpload]);

  useEffect(() => {
    if (!expiryEnabled && expiresOn) setExpiresOn("");
  }, [expiryEnabled, expiresOn]);

  const uploadFile = async (input: {
    documentType: string;
    title: string;
    file: File;
    expiresOn?: string;
  }) => {
    if (input.file.size < 1024 || input.file.size > 10 * 1024 * 1024) {
      throw new Error("Each file must be 1 KB – 10 MB.");
    }
    const form = new FormData();
    form.append("documentType", input.documentType);
    form.append("title", input.title);
    form.append("document", input.file);
    if (input.expiresOn) {
      form.append("expiresOn", input.expiresOn);
    }
    const response = await fetch(base, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
    const body = (await response.json()) as {
      success: boolean;
      data?: EmployeeDocument;
      error?: string;
    };
    if (!response.ok || !body.success || !body.data) {
      throw new Error(body.error || "Upload failed.");
    }
    return body.data;
  };

  const uploadRequired = async (typeKey: "id_proof" | "education_certificate") => {
    const file = typeKey === "id_proof" ? idFile : educationFile;
    if (!file) {
      showError("Choose a document file to upload.");
      return;
    }
    const label = typeKey === "id_proof" ? "ID proof" : "Education certificate";
    setRequiredUploading(typeKey);
    try {
      const created = await uploadFile({
        documentType: typeKey,
        title: label,
        file,
        expiresOn: typeKey === "id_proof" && idExpiry ? idExpiry : undefined,
      });
      const next = [created, ...documents.filter((row) => row.documentType !== typeKey)];
      publishDocuments(next);
      if (typeKey === "id_proof") {
        setIdFile(null);
        setIdExpiry("");
      } else {
        setEducationFile(null);
      }
      showSuccess(`${label} uploaded successfully.`);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload document.");
    } finally {
      setRequiredUploading(null);
    }
  };

  const onUpload = async () => {
    if (!files.length) {
      showError("Choose at least one document file.");
      return;
    }
    if (title.trim().length < 2) {
      showError("Document name must be at least 2 characters.");
      return;
    }
    if (expiryEnabled && !expiresOn) {
      showError("Expiry date is required for this document type.");
      return;
    }
    const oversized = files.find((item) => item.size < 1024 || item.size > 10 * 1024 * 1024);
    if (oversized) {
      showError("Each file must be 1 KB – 10 MB.");
      return;
    }
    setUploading(true);
    try {
      const uploaded = [];
      for (const [index, item] of files.entries()) {
        uploaded.push(
          await uploadFile({
            documentType,
            title: files.length > 1 ? `${title.trim()} (${index + 1})` : title.trim(),
            file: item,
            expiresOn: expiryEnabled && expiresOn ? expiresOn : undefined,
          }),
        );
      }
      publishDocuments([...uploaded.slice().reverse(), ...documents]);
      setUploadOpen(false);
      resetUploadForm();
      showSuccess(
        uploaded.length > 1
          ? `${uploaded.length} documents uploaded.`
          : "Document uploaded successfully.",
      );
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload document.");
    } finally {
      setUploading(false);
    }
  };

  const onDelete = async () => {
    if (!pendingDeleteId || deleting) {
      return;
    }
    const documentId = pendingDeleteId;
    setDeleting(true);
    try {
      await api(`${base}/${documentId}`, { method: "DELETE" });
      publishDocuments(documents.filter((row) => row.id !== documentId));
      showSuccess("Document deleted.");
      setPendingDeleteId(null);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete document.");
    } finally {
      setDeleting(false);
    }
  };

  const fetchBlob = async (row: EmployeeDocument, inline = false) => {
    const response = await fetch(`${base}/${row.id}/download${inline ? "?inline=1" : ""}`, {
      headers: authHeaders(),
    });
    if (!response.ok) {
      throw new Error(inline ? "Preview failed." : "Download failed.");
    }
    return response.blob();
  };

  const onDownload = async (row: EmployeeDocument) => {
    try {
      const blob = await fetchBlob(row, false);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = downloadName(row);
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download document.");
    }
  };

  const onPreview = async (row: EmployeeDocument) => {
    try {
      const blob = await fetchBlob(row, true);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not preview document.");
    }
  };

  const educationDocuments = documents.filter(
    (document) => document.documentType === "education_certificate",
  );
  const otherDocuments = documents.filter(
    (document) => !OTHER_DOCUMENT_TYPE_KEYS.has(document.documentType),
  );
  const visibleDocuments = nested
    ? otherDocuments
    : documents.filter(
        (document) => document.documentType !== "education_certificate" || educationVisible,
      );

  const educationToggle = educationDocuments.length ? (
    <button
      type="button"
      className={`employee-education-toggle${educationVisible ? " is-open" : ""}`}
      onClick={() => setEducationVisible((visible) => !visible)}
      aria-expanded={educationVisible}
    >
      <BookOpen size={15} aria-hidden />
      <span>
        {educationVisible ? "Hide certificates" : "Show certificates"} ({educationDocuments.length})
      </span>
    </button>
  ) : null;

  const renderUploadControl = (type: (typeof REQUIRED_DOCUMENT_TYPES)[number]) => {
    const file = type.key === "id_proof" ? idFile : educationFile;
    const busy = requiredUploading === type.key;
    return (
      <div className="employee-required-doc-form">
        <div className="employee-required-doc-controls">
          <div className="custom-file-picker">
            <label className="custom-file-btn">
              <Upload size={14} />
              <span>{file ? "Change file" : "Choose file"}</span>
              <input
                type="file"
                className="sr-only-file-input"
                accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                onChange={(event) => {
                  const next = event.target.files?.[0] ?? null;
                  if (type.key === "id_proof") setIdFile(next);
                  else setEducationFile(next);
                  event.target.value = "";
                }}
              />
            </label>
            {file ? (
              <span className="custom-file-selected" title={file.name}>
                <CheckCircle2 size={13} style={{ color: "var(--success)", flexShrink: 0 }} />
                <span className="file-name-truncate">{file.name}</span>
                <button
                  type="button"
                  className="clear-file-btn"
                  onClick={() => {
                    if (type.key === "id_proof") setIdFile(null);
                    else setEducationFile(null);
                  }}
                  title="Clear selected file"
                >
                  <X size={12} />
                </button>
              </span>
            ) : null}
          </div>

          {file && type.hasExpiry ? (
            <div className="custom-doc-date">
              <input
                className="employee-doc-expiry"
                type="date"
                value={idExpiry}
                placeholder="Expiry date"
                title="Document expiry date"
                onChange={(event) => setIdExpiry(event.target.value)}
              />
            </div>
          ) : null}

          {file ? (
            <Button
              type="button"
              variant="primary"
              disabled={busy || uploading}
              onClick={() => void uploadRequired(type.key)}
            >
              {busy ? "Uploading…" : `Upload ${type.label}`}
            </Button>
          ) : null}
        </div>
      </div>
    );
  };

  const requiredFields = (
    <div className="employee-required-docs">
      {REQUIRED_DOCUMENT_TYPES.map((type) => {
        const existing = documents.find((row) => row.documentType === type.key);
        return (
          <div key={type.key} className="employee-required-doc">
            <div className="employee-required-doc-head">
              <div className="employee-required-doc-title-group">
                <div className="employee-required-doc-icon">
                  {type.key === "id_proof" ? <ShieldCheck size={20} /> : <BookOpen size={20} />}
                </div>
                <div className="employee-required-doc-copy">
                  <strong>{type.label}</strong>
                  <p className="hint">Required before this record is complete.</p>
                </div>
              </div>
              {existing ? (
                <span
                  className={`status-pill ${
                    existing.verificationStatus === "verified"
                      ? "is-success"
                      : existing.verificationStatus === "rejected"
                        ? "is-danger"
                        : "is-attention"
                  }`}
                  style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
                >
                  {existing.verificationStatus === "verified" ? (
                    <>
                      <CheckCircle2 size={12} /> Verified
                    </>
                  ) : existing.verificationStatus === "rejected" ? (
                    <>
                      <AlertCircle size={12} /> Rejected
                    </>
                  ) : (
                    <>
                      <AlertCircle size={12} /> Pending review
                    </>
                  )}
                </span>
              ) : (
                <span
                  className="status-pill is-attention"
                  style={{ display: "inline-flex", alignItems: "center", gap: "0.3rem" }}
                >
                  <AlertCircle size={12} /> Pending
                </span>
              )}
            </div>

            {existing ? (
              <>
                <div className="employee-required-doc-file">
                  <div className="doc-file-info">
                    <div className="doc-file-icon">
                      <FileCheck size={18} />
                    </div>
                    <div className="doc-file-details">
                      <span className="doc-file-title" title={existing.title}>
                        {existing.title}
                      </span>
                      <span className="doc-file-meta">
                        Uploaded {displayDate(existing.uploadedAt.slice(0, 10))}
                        {existing.expiresOn ? ` · Expires ${displayDate(existing.expiresOn)}` : ""}
                      </span>
                    </div>
                  </div>
                  <div className="doc-file-actions">
                    {canPreview(existing.mimeType) ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm view-action"
                        onClick={() => void onPreview(existing)}
                      >
                        <Eye size={14} /> View
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => void onDownload(existing)}
                    >
                      <Download size={14} /> Download
                    </button>
                    {allowVerify && existing.verificationStatus === "pending" ? (
                      <>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: "var(--success)" }}
                          disabled={deciding}
                          onClick={() => void decide(existing.id, "approved")}
                        >
                          <CheckCircle2 size={14} /> Approve
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ color: "var(--danger)" }}
                          disabled={deciding}
                          onClick={() => {
                            setPendingRejectId(existing.id);
                            setRejectReason("");
                          }}
                        >
                          <X size={14} /> Reject
                        </button>
                      </>
                    ) : null}
                    {allowDelete ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ color: "var(--danger)" }}
                        onClick={() => setPendingDeleteId(existing.id)}
                        title="Delete document"
                      >
                        <Trash2 size={14} />
                      </button>
                    ) : null}
                  </div>
                </div>
                {existing.verificationStatus === "rejected" ? (
                  <div
                    style={{
                      marginTop: "0.5rem",
                      padding: "0.5rem 0.75rem",
                      background: "rgba(239, 68, 68, 0.08)",
                      border: "1px solid rgba(239, 68, 68, 0.25)",
                      borderRadius: "6px",
                      fontSize: "0.85rem",
                      color: "var(--danger, #ef4444)",
                    }}
                  >
                    <strong>Rejection reason:</strong>{" "}
                    {existing.rejectionReason || "No specific reason provided."}
                  </div>
                ) : null}
                {existing.verificationStatus === "rejected" && allowUpload ? (
                  <div
                    style={{
                      marginTop: "0.75rem",
                      borderTop: "1px dashed var(--border)",
                      paddingTop: "0.75rem",
                    }}
                  >
                    <p className="hint" style={{ marginBottom: "0.5rem" }}>
                      Upload a replacement document:
                    </p>
                    {renderUploadControl(type)}
                  </div>
                ) : null}
              </>
            ) : allowUpload ? (
              renderUploadControl(type)
            ) : (
              <p className="hint">Not uploaded yet.</p>
            )}
          </div>
        );
      })}
    </div>
  );

  const wrapBody = (body: ReactNode) =>
    nested ? (
      <section className="employee-documents">{body}</section>
    ) : (
      <SettingsFold
        icon={<FileText size={17} />}
        title="Documents"
        hint="Upload and manage files on this employee record."
      >
        {body}
      </SettingsFold>
    );

  if (loading) {
    return wrapBody(<LoadingMark label="Loading documents" />);
  }

  const list = (
    <>
      {requiredFields}
      {nested ? (
        <section className="employee-other-docs" aria-label="Other documents">
          <div className="employee-other-docs-head">
            <div>
              <h3>Other documents</h3>
              <p>Add any extra file you want on your record, such as a letter or certificate.</p>
            </div>
            {allowUpload ? (
              <Button type="button" variant="primary" onClick={() => openUpload()}>
                <Plus size={15} /> Add document
              </Button>
            ) : null}
          </div>
        </section>
      ) : (
        <div className="employee-documents-toolbar">
          <div className="docs-toolbar-left">
            <h4>Additional Documents</h4>
            <p className="hint">Upload extra credentials, certifications, or signed agreements.</p>
          </div>
          <div className="docs-toolbar-right">
            {educationToggle}
            {allowUpload ? (
              <Button type="button" variant="primary" onClick={() => openUpload()}>
                <Plus size={15} /> Upload document
              </Button>
            ) : null}
          </div>
        </div>
      )}
      {!documents.some((row) => row.documentType === "id_proof") ||
      !documents.some((row) => row.documentType === "education_certificate") ? (
        <p className="hint" style={{ marginTop: "0.5rem" }}>
          ID proof and an educational certificate are required before this record is complete.
        </p>
      ) : null}
      {visibleDocuments.length ? (
        <div className="data-table-wrap employee-docs-table-wrap">
          <table className="data-table employee-docs-table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Category</th>
                <th>Uploaded</th>
                <th>Expiry</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visibleDocuments.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div style={{ display: "flex", alignItems: "center", gap: "0.45rem" }}>
                      <FileText size={15} style={{ color: "var(--primary)", flexShrink: 0 }} />
                      <strong style={{ fontWeight: 600 }}>{row.title}</strong>
                    </div>
                  </td>
                  <td>
                    <span className="status-pill is-neutral" style={{ fontSize: "0.76rem" }}>
                      {row.documentTypeLabel}
                    </span>
                  </td>
                  <td>{row.category || "Other"}</td>
                  <td>{displayDate(row.uploadedAt.slice(0, 10))}</td>
                  <td className={row.expiresOn ? undefined : "is-empty-cell"}>
                    {row.expiresOn ? displayDate(row.expiresOn) : EMPTY_VALUE}
                  </td>
                  <td>
                    <span
                      className={`status-pill ${
                        row.verificationStatus === "verified"
                          ? "is-success"
                          : row.verificationStatus === "rejected"
                            ? "is-danger"
                            : "is-attention"
                      }`}
                      style={{ fontSize: "0.76rem" }}
                      title={row.rejectionReason ? `Reason: ${row.rejectionReason}` : undefined}
                    >
                      {displayLabel(row.verificationStatus || "unverified", {
                        unverified: "Unverified",
                        pending: "Pending",
                        verified: "Verified",
                        rejected: "Rejected",
                      })}
                    </span>
                    {row.verificationStatus === "rejected" && row.rejectionReason ? (
                      <div
                        className="hint"
                        style={{ fontSize: "0.72rem", color: "var(--danger)", marginTop: "0.2rem" }}
                      >
                        {row.rejectionReason}
                      </div>
                    ) : null}
                  </td>
                  <td className="row-actions">
                    {canPreview(row.mimeType) ? (
                      <button
                        type="button"
                        className="text-btn view-action"
                        onClick={() => void onPreview(row)}
                        title="View document"
                      >
                        <Eye size={13} style={{ display: "inline", verticalAlign: "-2px" }} /> View
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => void onDownload(row)}
                      title="Download document"
                    >
                      <Download size={13} style={{ display: "inline", verticalAlign: "-2px" }} />{" "}
                      Download
                    </button>
                    {allowVerify && row.verificationStatus === "pending" ? (
                      <>
                        <button
                          type="button"
                          className="text-btn text-success"
                          disabled={deciding}
                          onClick={() => void decide(row.id, "approved")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="text-btn text-danger"
                          disabled={deciding}
                          onClick={() => {
                            setPendingRejectId(row.id);
                            setRejectReason("");
                          }}
                        >
                          Reject
                        </button>
                      </>
                    ) : null}
                    {allowDelete ? (
                      <button
                        type="button"
                        className="text-btn text-danger"
                        onClick={() => setPendingDeleteId(row.id)}
                        title="Delete document"
                      >
                        <Trash2 size={13} style={{ display: "inline", verticalAlign: "-2px" }} />{" "}
                        Delete
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="employee-docs-empty-state">
          <div className="docs-empty-icon-box">
            <FileText size={24} />
          </div>
          <div className="docs-empty-copy">
            <strong>
              {nested ? "No other documents yet" : emptyLabel || "No additional documents uploaded"}
            </strong>
            <p className="hint">
              {nested
                ? "Use Add document when you want to keep another file on your record."
                : educationDocuments.length && !educationVisible
                  ? "Education certificates are hidden. Use Show certificates to list them."
                  : emptyLabel
                    ? "No documents on your employee record yet."
                    : "Additional files like tax forms, contracts, or offer letters will appear here."}
            </p>
          </div>
        </div>
      )}
    </>
  );

  return (
    <>
      {wrapBody(list)}
      <FormModal
        open={uploadOpen}
        title="Upload Document"
        description="Attach and upload files to this employee record."
        busy={uploading}
        submitLabel="Upload documents"
        pinned
        className="employee-doc-upload-modal"
        icon={<UploadCloud size={20} />}
        onClose={() => {
          if (!uploading) {
            setUploadOpen(false);
            resetUploadForm();
          }
        }}
        onSubmit={onUpload}
      >
        <div className="doc-modal-content">
          <div className="doc-modal-field">
            <span className="doc-modal-label">Document type</span>
            <Select
              value={documentType}
              onChange={setDocumentType}
              options={documentTypes
                .filter((type) => !OTHER_DOCUMENT_TYPE_KEYS.has(type.key))
                .map((type) => ({ value: type.key, label: type.label }))}
            />
          </div>

          <div className="doc-modal-field">
            <span className="doc-modal-label">Document name</span>
            <input
              type="text"
              className="doc-modal-input"
              value={title}
              maxLength={191}
              placeholder="e.g. Signed Offer Letter, Degree Certificate, NDA"
              onChange={(event) => setTitle(event.target.value)}
            />
          </div>

          <div className="doc-modal-field">
            <div className="doc-modal-label-row">
              <span className="doc-modal-label">Expiry date</span>
              {expiryEnabled ? (
                <span
                  className="status-pill is-attention"
                  style={{ fontSize: "0.72rem", padding: "0.1rem 0.45rem" }}
                >
                  Required
                </span>
              ) : (
                <span className="hint" style={{ fontSize: "0.75rem" }}>
                  Optional for this document type
                </span>
              )}
            </div>
            <input
              className="doc-modal-input employee-doc-expiry"
              type="date"
              value={expiryEnabled ? expiresOn : ""}
              disabled={!expiryEnabled}
              required={expiryEnabled}
              aria-disabled={!expiryEnabled}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </div>

          <div className="doc-modal-field">
            <span className="doc-modal-label">Files</span>
            <div className="doc-dropzone">
              <div className="doc-dropzone-icon-box">
                <UploadCloud size={22} />
              </div>
              <div className="doc-dropzone-text">
                <span className="doc-dropzone-title">Click to choose or drag & drop files</span>
                <span className="doc-dropzone-hint">
                  PDF, Word, JPG, or PNG · 1 KB – 10 MB each
                </span>
              </div>
              <input
                type="file"
                multiple
                className="doc-dropzone-input"
                accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
              />
            </div>
            {files.length ? (
              <div className="doc-selected-files">
                {files.map((item, index) => (
                  <div key={index} className="doc-file-tag">
                    <div className="doc-file-tag-left">
                      <FileText size={15} style={{ color: "var(--primary)", flexShrink: 0 }} />
                      <span className="doc-file-tag-name" title={item.name}>
                        {item.name}
                      </span>
                      <span className="doc-file-tag-size">
                        ({(item.size / 1024).toFixed(0)} KB)
                      </span>
                    </div>
                    <button
                      type="button"
                      className="doc-file-tag-remove"
                      onClick={() => setFiles(files.filter((_, i) => i !== index))}
                      title="Remove file"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </FormModal>
      <ConfirmDialog
        open={Boolean(pendingDeleteId)}
        title="Delete document?"
        description="This document will be permanently removed from the employee record."
        confirmLabel="Delete document"
        danger
        busy={deleting}
        onClose={() => !deleting && setPendingDeleteId(null)}
        onConfirm={() => void onDelete()}
      />
      <ConfirmDialog
        open={Boolean(pendingRejectId)}
        title="Reject document?"
        description={
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              gap: "0.75rem",
              marginTop: "0.5rem",
            }}
          >
            <p style={{ margin: 0 }}>
              The employee will be notified that this document was rejected so they can re-upload.
            </p>
            <label
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "0.35rem",
                fontSize: "0.85rem",
                fontWeight: 500,
              }}
            >
              <span>Reason for rejection (optional)</span>
              <textarea
                className="doc-modal-input"
                rows={3}
                value={rejectReason}
                maxLength={500}
                placeholder="e.g. Expired document, blurry text, incorrect file uploaded..."
                onChange={(event) => setRejectReason(event.target.value)}
                style={{ resize: "vertical", fontFamily: "inherit" }}
              />
            </label>
          </div>
        }
        confirmLabel="Reject document"
        danger
        busy={deciding}
        onClose={() => {
          if (!deciding) {
            setPendingRejectId(null);
            setRejectReason("");
          }
        }}
        onConfirm={() => {
          if (pendingRejectId) {
            void decide(pendingRejectId, "rejected", rejectReason.trim() || undefined);
          }
        }}
      />
    </>
  );
}
