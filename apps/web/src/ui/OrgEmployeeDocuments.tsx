import { BookOpen, CircleAlert } from "lucide-react";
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
  endpointBase,
  nested = false,
  typesEndpoint = "/api/org/employees/document-types",
  initialTypes,
  showToolbar = true,
  emptyLabel,
  onBindUpload,
  onDocumentsChange,
}: {
  userId?: string;
  canEdit: boolean;
  canUpload?: boolean;
  canDelete?: boolean;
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

  const publishDocuments = (rows: EmployeeDocument[]) => {
    setDocuments(rows);
    onDocumentsChange?.(rows);
  };

  const decide = async (documentId: string, decision: "approved" | "rejected") => {
    try {
      await api(`${base}/${documentId}/decision`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      showSuccess(decision === "approved" ? "Document approved." : "Document rejected.");
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update this document.");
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
    if (input.expiresOn) form.append("expiresOn", input.expiresOn);
    const response = await fetch(base, {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
    const body = await response.json();
    if (!response.ok || !body.success) {
      throw new Error(body.message || "Upload failed.");
    }
    return body.data as EmployeeDocument;
  };

  const uploadRequired = async (key: "id_proof" | "education_certificate") => {
    const file = key === "id_proof" ? idFile : educationFile;
    const label = key === "id_proof" ? "ID proof" : "Education certificate";
    if (!file) {
      showError(`Choose a file for ${label}.`);
      return;
    }
    if (key === "id_proof" && !idExpiry) {
      showError("Expiry date is required for ID proof.");
      return;
    }
    setRequiredUploading(key);
    try {
      const uploaded = await uploadFile({
        documentType: key,
        title: label,
        file,
        expiresOn: key === "id_proof" ? idExpiry : undefined,
      });
      publishDocuments([uploaded, ...documents]);
      if (key === "id_proof") {
        setIdFile(null);
        setIdExpiry("");
      } else {
        setEducationFile(null);
      }
      showSuccess(`${label} uploaded.`);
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
      publishDocuments([...uploaded.reverse(), ...documents]);
      setUploadOpen(false);
      resetUploadForm();
      showSuccess(
        uploaded.length > 1 ? `${uploaded.length} documents uploaded.` : "Document uploaded.",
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
  const visibleDocuments = documents.filter(
    (document) => document.documentType !== "education_certificate" || educationVisible,
  );

  const educationToggle = educationDocuments.length ? (
    <button
      type="button"
      className={`employee-education-toggle${educationVisible ? " is-open" : ""}`}
      onClick={() => setEducationVisible((visible) => !visible)}
      aria-expanded={educationVisible}
      aria-label={educationVisible ? "Hide education documents" : "Show education documents"}
      title={educationVisible ? "Hide education documents" : "Show education documents"}
    >
      <BookOpen size={16} aria-hidden />
      {nested ? (educationVisible ? "Hide education" : "Show education") : null}
    </button>
  ) : null;

  const uploadButton = allowUpload ? (
    <Button type="button" variant="ghost" onClick={() => openUpload()}>
      Upload document
    </Button>
  ) : null;

  const requiredFields = (
    <div className="employee-required-docs">
      {REQUIRED_DOCUMENT_TYPES.map((type) => {
        const existing = documents.find((row) => row.documentType === type.key);
        const file = type.key === "id_proof" ? idFile : educationFile;
        const busy = requiredUploading === type.key;
        return (
          <div key={type.key} className="employee-required-doc">
            <div>
              <strong>{type.label}</strong>
              <p className="hint">Required before this record is complete.</p>
            </div>
            {existing ? (
              <div className="employee-required-doc-file">
                <span>{existing.title}</span>
                <span className="row-actions">
                  {canPreview(existing.mimeType) ? (
                    <button
                      type="button"
                      className="text-btn"
                      onClick={() => void onPreview(existing)}
                    >
                      View
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() => void onDownload(existing)}
                  >
                    Download
                  </button>
                </span>
              </div>
            ) : allowUpload ? (
              <div className="employee-required-doc-form">
                <label>
                  File
                  <input
                    type="file"
                    accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
                    onChange={(event) => {
                      const next = event.target.files?.[0] ?? null;
                      if (type.key === "id_proof") setIdFile(next);
                      else setEducationFile(next);
                    }}
                  />
                </label>
                <label>
                  Expiry date
                  <input
                    className="employee-doc-expiry"
                    type="date"
                    value={type.hasExpiry ? idExpiry : ""}
                    disabled={!type.hasExpiry}
                    onChange={(event) => setIdExpiry(event.target.value)}
                  />
                </label>
                <Button
                  type="button"
                  disabled={!file || busy || uploading}
                  onClick={() => void uploadRequired(type.key)}
                >
                  {busy ? "Uploading…" : `Upload ${type.label.toLowerCase()}`}
                </Button>
              </div>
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
      <SettingsFold title="Documents" hint="Upload and manage files on this employee record.">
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
        showToolbar || educationDocuments.length ? (
          <div className="employee-documents-actions profile-documents-toolbar">
            {educationToggle}
            {showToolbar ? uploadButton : null}
          </div>
        ) : null
      ) : (
        <div className="employee-documents-actions">
          {educationToggle}
          {uploadButton}
        </div>
      )}
      {!documents.some((row) => row.documentType === "id_proof") ||
      !documents.some((row) => row.documentType === "education_certificate") ? (
        <p className="hint">
          ID proof and an educational certificate are required before this record is complete.
        </p>
      ) : null}
      {visibleDocuments.length ? (
        <div className="data-table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Document</th>
                <th>Type</th>
                <th>Category</th>
                <th>Uploaded</th>
                <th>Expiry</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {visibleDocuments.map((row) => (
                <tr key={row.id}>
                  <td>{row.title}</td>
                  <td>{row.documentTypeLabel}</td>
                  <td>{row.category || "Other"}</td>
                  <td>{displayDate(row.uploadedAt.slice(0, 10))}</td>
                  <td className={row.expiresOn ? undefined : "is-empty-cell"}>
                    {row.expiresOn ? displayDate(row.expiresOn) : EMPTY_VALUE}
                  </td>
                  <td>
                    {displayLabel(row.verificationStatus || "unverified", {
                      unverified: "Unverified",
                      pending: "Pending",
                      verified: "Verified",
                      rejected: "Rejected",
                    })}
                  </td>
                  <td className="row-actions">
                    {canPreview(row.mimeType) ? (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => void onPreview(row)}
                      >
                        View
                      </button>
                    ) : null}
                    <button type="button" className="text-btn" onClick={() => void onDownload(row)}>
                      Download
                    </button>
                    {canEdit && row.verificationStatus === "pending" ? (
                      <>
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void decide(row.id, "approved")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="text-btn"
                          onClick={() => void decide(row.id, "rejected")}
                        >
                          Reject
                        </button>
                      </>
                    ) : null}
                    {allowDelete ? (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => setPendingDeleteId(row.id)}
                      >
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
        <p className={emptyLabel ? "profile-documents-empty" : "hint"}>
          {educationDocuments.length ? (
            "Education documents are hidden. Click the book icon to view them."
          ) : emptyLabel ? (
            <>
              <CircleAlert size={14} strokeWidth={2.2} aria-hidden />
              {emptyLabel}
            </>
          ) : nested ? (
            "No documents on your employee record yet."
          ) : (
            "No documents uploaded for this employee yet."
          )}
        </p>
      )}
    </>
  );

  return (
    <>
      {wrapBody(list)}
      <FormModal
        open={uploadOpen}
        title="Upload other documents"
        description="Use this for files other than ID proof and the education certificate."
        busy={uploading}
        submitLabel="Upload"
        onClose={() => {
          if (!uploading) {
            setUploadOpen(false);
            resetUploadForm();
          }
        }}
        onSubmit={onUpload}
      >
        <label>
          Document type
          <Select
            value={documentType}
            onChange={setDocumentType}
            options={documentTypes
              .filter((type) => !OTHER_DOCUMENT_TYPE_KEYS.has(type.key))
              .map((type) => ({ value: type.key, label: type.label }))}
          />
        </label>
        <label>
          Document name
          <input
            type="text"
            value={title}
            maxLength={191}
            placeholder="e.g. Aadhaar card, Signed offer letter"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <div style={{ display: "grid", gap: "0.35rem" }}>
          <label>
            Expiry date{expiryEnabled ? " (required)" : ""}
            <input
              className="employee-doc-expiry"
              type="date"
              value={expiryEnabled ? expiresOn : ""}
              disabled={!expiryEnabled}
              required={expiryEnabled}
              aria-disabled={!expiryEnabled}
              onChange={(event) => setExpiresOn(event.target.value)}
            />
          </label>
          {!expiryEnabled ? (
            <small
              style={{
                color: "var(--muted)",
                fontSize: "0.75rem",
                lineHeight: 1.4,
                display: "block",
              }}
            >
              Expiry not required for this document type.
            </small>
          ) : null}
        </div>
        <label>
          Files
          <input
            type="file"
            multiple
            accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
            onChange={(event) => setFiles(Array.from(event.target.files ?? []))}
          />
          <small className="hint">
            PDF, Word, JPG, or PNG. 1 KB – 10 MB each. You can select more than one file for this
            document type.
          </small>
          {files.length ? (
            <small className="hint">{files.map((item) => item.name).join(", ")}</small>
          ) : null}
        </label>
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
    </>
  );
}
