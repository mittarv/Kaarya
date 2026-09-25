import {
  BadgeCheck,
  BookOpen,
  BriefcaseBusiness,
  CircleAlert,
  FileText,
  GraduationCap,
  House,
  Upload,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { getToken } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { displayDate, displayLabel, EMPTY_VALUE } from "../lib/profile-display";
import type { EmployeeDocument, EmployeeDocumentType } from "../lib/types";
import Button from "../ui/Button";
import ConfirmDialog from "../ui/ConfirmDialog";
import FilePicker from "../ui/FilePicker";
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
  const [file, setFile] = useState<File | null>(null);
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
  const [educationVisible, setEducationVisible] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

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

  const openUpload = (nextDocumentType = "other") => {
    resetUploadForm();
    setDocumentType(nextDocumentType);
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

  const documentExpiryUnavailable = (type: string) => ["id_proof", "address_proof"].includes(type);

  const profileDocumentTypes = [
    {
      key: "id_proof",
      aliases: ["identity_proof", "id_proof", "government_id"],
      label: "Identity Proof",
      required: true,
      icon: BadgeCheck,
    },
    {
      key: "address_proof",
      aliases: ["address_proof", "proof_of_address"],
      label: "Address Proof",
      required: true,
      icon: House,
    },
    {
      key: "education_certificate",
      aliases: ["education_certificate", "education", "degree"],
      label: "Education Documents",
      required: false,
      icon: GraduationCap,
    },
    {
      key: "experience_letter",
      aliases: ["previous_employment", "experience_letter", "employment"],
      label: "Previous Employment Documents",
      required: false,
      icon: BriefcaseBusiness,
    },
    {
      key: "other",
      aliases: ["other", "other_document"],
      label: "Other Documents",
      required: false,
      icon: FileText,
    },
  ];

  const profileDocumentCards = profileDocumentTypes.map((type) => {
    const document = documents.find((row) => type.aliases.includes(row.documentType));
    const descriptions: Record<string, string> = {
      id_proof:
        "Upload a government-issued identity proof (e.g. Aadhaar, Passport, Driving License)",
      address_proof: "Upload a document that serves as proof of your current address.",
      education_certificate:
        "Upload your highest qualification certificates (e.g. degree, diploma).",
      experience_letter: "Upload experience letters or relieving letters (if applicable).",
      other: "Upload any other relevant documents (if applicable).",
    };
    return (
      <article key={type.key} className="profile-document-card">
        <div className="profile-document-card-icon" aria-hidden>
          <type.icon size={16} strokeWidth={2} />
        </div>
        <div className="profile-document-card-copy">
          <strong>
            {type.label}
            {type.required ? <sup>*</sup> : null}
          </strong>
          <span>{descriptions[type.key] || "Upload the required document."}</span>
        </div>
        {document ? (
          <div className="profile-document-card-uploaded">
            <strong>{document.title}</strong>
            <div>
              {canPreview(document.mimeType) ? (
                <button type="button" onClick={() => void onPreview(document)}>
                  View
                </button>
              ) : null}
              <button type="button" onClick={() => void onDownload(document)}>
                Download
              </button>
              {allowDelete ? (
                <button type="button" onClick={() => setPendingDeleteId(document.id)}>
                  Remove
                </button>
              ) : null}
            </div>
          </div>
        ) : allowUpload ? (
          <Button
            type="button"
            variant="ghost"
            className="profile-document-upload-button"
            onClick={() => openUpload(type.key)}
          >
            <Upload size={15} strokeWidth={2.1} aria-hidden />
            <span>Upload file</span>
            <small>or drag and drop</small>
          </Button>
        ) : null}
      </article>
    );
  });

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

  const profileList = <div className="profile-document-card-list">{profileDocumentCards}</div>;

  return (
    <>
      {wrapBody(list)}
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
            onChange={(next) => {
              setDocumentType(next);
              if (documentExpiryUnavailable(next)) {
                setExpiresOn("");
              }
            }}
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
        <div style={{ display: "grid", gap: "0.35rem" }}>
          <label>
            Expiry date
            <input
              type="date"
              value={expiresOn}
              onChange={(event) => setExpiresOn(event.target.value)}
              disabled={documentExpiryUnavailable(documentType)}
              aria-disabled={documentExpiryUnavailable(documentType)}
            />
          </label>
          {documentExpiryUnavailable(documentType) ? (
            <small
              style={{
                color: "#64748b",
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
          File
          <FilePicker
            accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg"
            file={file}
            onChange={setFile}
            hint="PDF, Word, JPG or PNG · drop or browse"
          />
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
