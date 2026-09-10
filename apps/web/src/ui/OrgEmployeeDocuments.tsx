import { BookOpen } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { getToken } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeDocument, EmployeeDocumentType } from "../lib/types";
import Button from "../ui/Button";
import FormModal from "../ui/FormModal";
import LoadingMark from "../ui/LoadingMark";
import Select from "../ui/Select";
import SettingsFold from "../ui/SettingsFold";

const downloadName = (row: EmployeeDocument) => {
  const ext = row.fileName.includes(".") ? row.fileName.slice(row.fileName.lastIndexOf(".")) : "";
  return `${row.title}${ext}`;
};

export default function OrgEmployeeDocuments({
  userId,
  canEdit,
}: {
  userId: string;
  canEdit: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [documentTypes, setDocumentTypes] = useState<EmployeeDocumentType[]>([]);
  const [documentType, setDocumentType] = useState("other");
  const [title, setTitle] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
  const [educationVisible, setEducationVisible] = useState(false);

  const load = async () => {
    const body = await api<{ success: true; data: EmployeeDocument[] }>(
      `/api/org/employees/${userId}/documents`,
    );
    setDocuments(body.data);
  };

  useEffect(() => {
    setLoading(true);
    void Promise.all([
      load(),
      api<{ success: true; data: EmployeeDocumentType[] }>(
        "/api/org/employees/document-types",
      ).then((body) => setDocumentTypes(body.data)),
    ])
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load documents."))
      .finally(() => setLoading(false));
  }, [userId, showError]);

  const resetUploadForm = () => {
    setDocumentType("other");
    setTitle("");
    setFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const openUpload = () => {
    resetUploadForm();
    setUploadOpen(true);
  };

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
      const token = getToken();
      const orgId = localStorage.getItem("hrms_org");
      const headers: Record<string, string> = {};
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
      if (orgId) {
        headers["x-organization-id"] = orgId;
      }
      const response = await fetch(`/api/org/employees/${userId}/documents`, {
        method: "POST",
        headers,
        body: form,
      });
      const body = await response.json();
      if (!response.ok || !body.success) {
        throw new Error(body.message || "Upload failed.");
      }
      setDocuments((rows) => [body.data, ...rows]);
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
      await api(`/api/org/employees/${userId}/documents/${documentId}`, { method: "DELETE" });
      setDocuments((rows) => rows.filter((row) => row.id !== documentId));
      showSuccess("Document deleted.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not delete document.");
    }
  };

  const onDownload = async (row: EmployeeDocument) => {
    try {
      const token = getToken();
      const orgId = localStorage.getItem("hrms_org");
      const headers: Record<string, string> = {};
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
      if (orgId) {
        headers["x-organization-id"] = orgId;
      }
      const response = await fetch(`/api/org/employees/${userId}/documents/${row.id}/download`, {
        headers,
      });
      if (!response.ok) {
        throw new Error("Download failed.");
      }
      const blob = await response.blob();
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

  if (loading) {
    return (
      <SettingsFold title="Documents" hint="Upload and manage files on this employee record.">
        <LoadingMark label="Loading documents" />
      </SettingsFold>
    );
  }

  const educationDocuments = documents.filter(
    (document) => document.documentType === "education_certificate",
  );
  const visibleDocuments = documents.filter(
    (document) => document.documentType !== "education_certificate" || educationVisible,
  );

  return (
    <>
      <SettingsFold title="Documents" hint="Upload and manage files on this employee record.">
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
        {visibleDocuments.length ? (
          <div className="data-table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Document</th>
                  <th>Type</th>
                  <th>File</th>
                  <th>Size</th>
                  <th>Uploaded</th>
                  <th>By</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {visibleDocuments.map((row) => (
                  <tr key={row.id}>
                    <td>{row.title}</td>
                    <td>{row.documentTypeLabel}</td>
                    <td className="muted">{row.fileName}</td>
                    <td>{Math.round(row.fileSize / 1024)} KB</td>
                    <td>{new Date(row.uploadedAt).toLocaleString()}</td>
                    <td className={row.uploadedBy?.name ? undefined : "is-empty-cell"}>
                      {row.uploadedBy?.name || "—"}
                    </td>
                    <td className="row-actions">
                      <button
                        type="button"
                        className="text-btn"
                        onClick={() => void onDownload(row)}
                      >
                        View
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
          <p className="hint">
            {educationDocuments.length
              ? "Education documents are hidden. Click the book icon to view them."
              : "No documents uploaded for this employee yet."}
          </p>
        )}
      </SettingsFold>

      <FormModal
        open={uploadOpen}
        title="Upload document"
        description="Choose what kind of document this is and give it a clear name for the employee record."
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
          File
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          {file ? <span className="hint">{file.name}</span> : null}
        </label>
      </FormModal>
    </>
  );
}
