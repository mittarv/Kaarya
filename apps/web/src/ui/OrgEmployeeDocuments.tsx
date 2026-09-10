import { BookOpen, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { getToken } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { displayDate, displayLabel, EMPTY_VALUE } from "../lib/profile-display";
import type { EmployeeDocument, EmployeeDocumentType } from "../lib/types";
import Button from "../ui/Button";
import FilePicker from "../ui/FilePicker";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";

const downloadName = (row: EmployeeDocument) => {
  const ext = row.fileName.includes(".") ? row.fileName.slice(row.fileName.lastIndexOf(".")) : "";
  return `${row.title}${ext}`;
};

const authHeaders = () => {
  const token = getToken();
  const orgId = localStorage.getItem("hrms_org");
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

export default function OrgEmployeeDocuments({
  userId,
  canEdit,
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
  endpointBase?: string;
  nested?: boolean;
  typesEndpoint?: string;
  initialTypes?: EmployeeDocumentType[];
  showToolbar?: boolean;
  emptyLabel?: string;
  onBindUpload?: (open: () => void) => void;
  onDocumentsChange?: (documents: EmployeeDocument[]) => void;
}) {
  const base = endpointBase || `/api/org/employees/${userId}/documents`;
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [documentTypes, setDocumentTypes] = useState<EmployeeDocumentType[]>(initialTypes ?? []);
  const [documentType, setDocumentType] = useState("other");
  const [title, setTitle] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
  const [educationVisible, setEducationVisible] = useState(false);

  const publishDocuments = (rows: EmployeeDocument[]) => {
    setDocuments(rows);
    onDocumentsChange?.(rows);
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
    setFile(null);
  };

  const openUpload = () => {
    resetUploadForm();
    setUploadOpen(true);
  };

  useEffect(() => {
    onBindUpload?.(openUpload);
  }, [onBindUpload]);

  const onUpload = async () => {
    if (!file) {
      showError("Choose a document file.");
      return;
    }
    if (title.trim().length < 2) {
      showError("Document name must be at least 2 characters.");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append("documentType", documentType);
      form.append("title", title.trim());
      form.append("document", file);
      if (expiresOn) {
        form.append("expiresOn", expiresOn);
      }
      const response = await fetch(base, {
        method: "POST",
        headers: authHeaders(),
        body: form,
      });
      const body = await response.json();
      if (!response.ok || !body.success) {
        throw new Error(body.message || "Upload failed.");
      }
      publishDocuments([body.data, ...documents]);
      setUploadOpen(false);
      resetUploadForm();
      showSuccess(body.message || "Document uploaded.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload document.");
    } finally {
      setUploading(false);
    }
  };

  const onDelete = async (documentId: string) => {
    if (!window.confirm("Delete this document?")) return;
    try {
      await api(`${base}/${documentId}`, { method: "DELETE" });
      publishDocuments(documents.filter((row) => row.id !== documentId));
      showSuccess("Document deleted.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete document.");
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

  if (loading) {
    return <LoadingMark label="Loading documents" />;
  }

  const educationDocuments = documents.filter(
    (document) => document.documentType === "education_certificate",
  );
  const visibleDocuments = documents.filter(
    (document) => document.documentType !== "education_certificate" || educationVisible,
  );

  return (
    <section className={nested ? "employee-documents" : "card employee-documents"}>
      {nested ? null : (
        <div className="god-section-head">
          <h2>Documents</h2>
          <div className="employee-documents-actions">
            {educationDocuments.length ? (
              <button
                type="button"
                className={`employee-education-toggle${educationVisible ? " is-open" : ""}`}
                onClick={() => setEducationVisible((visible) => !visible)}
                aria-expanded={educationVisible}
                aria-label={
                  educationVisible ? "Hide education documents" : "Show education documents"
                }
                title={educationVisible ? "Hide education documents" : "Show education documents"}
              >
                <BookOpen size={16} aria-hidden />
              </button>
            ) : null}
            {canEdit ? (
              <Button type="button" variant="ghost" onClick={openUpload}>
                Upload document
              </Button>
            ) : null}
          </div>
        </div>
      )}
      {nested && showToolbar ? (
        <div className="employee-documents-actions profile-documents-toolbar">
          {educationDocuments.length ? (
            <button
              type="button"
              className={`employee-education-toggle${educationVisible ? " is-open" : ""}`}
              onClick={() => setEducationVisible((visible) => !visible)}
              aria-expanded={educationVisible}
            >
              <BookOpen size={16} aria-hidden />
              {educationVisible ? "Hide education" : "Show education"}
            </button>
          ) : null}
          {canEdit ? (
            <Button type="button" variant="ghost" onClick={openUpload}>
              Upload document
            </Button>
          ) : null}
        </div>
      ) : null}
      {nested && !showToolbar && educationDocuments.length ? (
        <div className="employee-documents-actions profile-documents-toolbar">
          <button
            type="button"
            className={`employee-education-toggle${educationVisible ? " is-open" : ""}`}
            onClick={() => setEducationVisible((visible) => !visible)}
            aria-expanded={educationVisible}
          >
            <BookOpen size={16} aria-hidden />
            {educationVisible ? "Hide education" : "Show education"}
          </button>
        </div>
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
                    {canEdit ? (
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => void onDelete(row.id)}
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

      <FormModal
        open={uploadOpen}
        title="Upload document"
        description="This file is stored on the employee record used by People & Structure."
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
            options={documentTypes.map((type) => ({ value: type.key, label: type.label }))}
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
        <label>
          Expiry date
          <input
            type="date"
            value={expiresOn}
            onChange={(event) => setExpiresOn(event.target.value)}
          />
        </label>
        <label>
          File
          <FilePicker
            accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
            file={file}
            onChange={setFile}
            hint="PDF, Word, JPG or PNG · drop or browse"
          />
        </label>
      </FormModal>
    </section>
  );
}
