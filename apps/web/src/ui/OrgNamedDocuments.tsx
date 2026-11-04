import { Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeDocument } from "../lib/types";
import Button from "./Button";
import FilePicker from "./FilePicker";

const HIDDEN_TYPES = new Set([
  "id_proof",
  "address_proof",
  "identity_document",
  "bank_statutory",
  "tax_form",
]);

export default function OrgNamedDocuments({
  endpoint,
  canEdit,
  canUpload,
  canDelete,
  canView = true,
  documentType = "other",
  includeTypes,
  title,
  hint = "Add a document name and upload the file.",
}: {
  endpoint: string;
  canEdit: boolean;
  canUpload?: boolean;
  canDelete?: boolean;
  canView?: boolean;
  documentType?: string;
  includeTypes?: string[];
  title?: string;
  hint?: string;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [documents, setDocuments] = useState<EmployeeDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const allowUpload = canUpload ?? canEdit;
  const allowDelete = canDelete ?? canEdit;

  const load = useCallback(async () => {
    if (!canView) {
      setDocuments([]);
      setLoading(false);
      return;
    }
    try {
      const body = await api<{ success: true; data: EmployeeDocument[] }>(endpoint);
      const rows = body.data || [];
      setDocuments(
        rows.filter((row) =>
          includeTypes
            ? includeTypes.includes(row.documentType)
            : !HIDDEN_TYPES.has(row.documentType),
        ),
      );
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not load documents.");
    } finally {
      setLoading(false);
    }
  }, [endpoint, includeTypes?.join("|"), showError]);

  useEffect(() => {
    void load();
  }, [load, canView]);

  const upload = async () => {
    const titleValue = name.trim();
    if (titleValue.length < 2) {
      showError("Enter a document name.");
      return;
    }
    if (!file) {
      showError("Choose a file to upload.");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append("document", file);
      form.append("title", titleValue);
      form.append("documentType", documentType);
      await api(endpoint, { method: "POST", body: form });
      setName("");
      setFile(null);
      showSuccess("Document uploaded.");
      await load();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not upload document.");
    } finally {
      setUploading(false);
    }
  };

  const remove = async (id: string) => {
    try {
      await api(`${endpoint}/${id}`, { method: "DELETE" });
      setDocuments((current) => current.filter((row) => row.id !== id));
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not remove document.");
    }
  };

  return (
    <div className="named-documents">
      {title || hint ? (
        <div className="employee-profile-subhead named-documents-head">
          <div>
            {title ? <h3>{title}</h3> : null}
            {hint ? <p className={title ? "hint" : "hint employee-profile-intro"}>{hint}</p> : null}
          </div>
        </div>
      ) : null}
      {loading ? <p className="hint">Loading documents…</p> : null}
      {documents.map((row) => (
        <div key={row.id} className="named-documents-row">
          <span className="named-documents-row-copy">
            <strong>{row.title}</strong>
            <span>{row.fileName}</span>
          </span>
          {allowDelete ? (
            <Button type="button" variant="ghost" onClick={() => void remove(row.id)}>
              <Trash2 size={14} /> Remove
            </Button>
          ) : null}
        </div>
      ))}
      {!loading && documents.length === 0 ? <p className="hint">No documents yet.</p> : null}
      {allowUpload ? (
        <div className="named-documents-form">
          <label className="named-documents-field">
            Document name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={191}
              placeholder="Enter document name"
            />
          </label>
          <div className="named-documents-field">
            <span>File</span>
            <FilePicker
              accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
              file={file}
              onChange={setFile}
              label="Upload file"
            />
          </div>
          <div className="named-documents-actions">
            <Button type="button" onClick={() => void upload()} disabled={uploading}>
              <Upload size={14} /> {uploading ? "Uploading…" : "Add document"}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
