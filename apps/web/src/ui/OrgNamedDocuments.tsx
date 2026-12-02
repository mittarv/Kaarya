import { Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import type { EmployeeDocument } from "../lib/types";
import Button from "./Button";
import {
  DocumentLoadError,
  filterNamedDocuments,
  isAbortError,
  loadErrorMessage,
} from "./DocumentLoadError";
import FilePicker from "./FilePicker";

export default function OrgNamedDocuments({
  endpoint,
  canEdit,
  canUpload,
  canDelete,
  canView = true,
  documentType = "other",
  includeTypes,
  initialDocuments,
  onLoaded,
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
  initialDocuments?: EmployeeDocument[] | null;
  onLoaded?: (documents: EmployeeDocument[]) => void;
  title?: string;
  hint?: string;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const includeKey = includeTypes?.join("|");
  const filterDocuments = useCallback(
    (rows: EmployeeDocument[]) => filterNamedDocuments(rows, includeTypes),
    [includeKey],
  );
  const [documents, setDocuments] = useState<EmployeeDocument[]>(() =>
    canView && Array.isArray(initialDocuments) ? filterDocuments(initialDocuments) : [],
  );
  const [loading, setLoading] = useState(() => canView && !Array.isArray(initialDocuments));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const allowUpload = canUpload ?? canEdit;
  const allowDelete = canDelete ?? canEdit;
  const rawDocumentsRef = useRef<EmployeeDocument[]>(initialDocuments ?? []);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const retryAbortRef = useRef<AbortController | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      if (!canView) {
        rawDocumentsRef.current = [];
        setDocuments([]);
        setLoadError(null);
        setLoading(false);
        return;
      }
      let activeSignal = signal;
      if (!activeSignal) {
        retryAbortRef.current?.abort();
        const controller = new AbortController();
        retryAbortRef.current = controller;
        activeSignal = controller.signal;
      }
      setLoadError(null);
      setLoading(true);
      try {
        const body = await api<{ success: true; data: EmployeeDocument[] }>(endpoint, {
          signal: activeSignal,
        });
        if (activeSignal.aborted) return;
        const rows = body.data || [];
        rawDocumentsRef.current = rows;
        setDocuments(filterDocuments(rows));
        onLoadedRef.current?.(rows);
      } catch (error) {
        if (activeSignal.aborted || isAbortError(error)) return;
        setLoadError(loadErrorMessage(error, "Could not load documents."));
      } finally {
        if (!activeSignal.aborted) {
          setLoading(false);
        }
      }
    },
    [canView, endpoint, filterDocuments],
  );

  useEffect(() => {
    if (!canView) {
      rawDocumentsRef.current = [];
      setDocuments([]);
      setLoadError(null);
      setLoading(false);
      return;
    }
    if (Array.isArray(initialDocuments)) {
      rawDocumentsRef.current = initialDocuments;
      setDocuments(filterDocuments(initialDocuments));
      setLoadError(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
      retryAbortRef.current?.abort();
    };
  }, [canView, filterDocuments, initialDocuments, load]);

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
      const nextRaw = rawDocumentsRef.current.filter((row) => row.id !== id);
      rawDocumentsRef.current = nextRaw;
      setDocuments((current) => current.filter((row) => row.id !== id));
      onLoadedRef.current?.(nextRaw);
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
      {!loading && loadError ? (
        <DocumentLoadError message={loadError} onRetry={() => void load()} />
      ) : null}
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
      {!loading && !loadError && documents.length === 0 ? (
        <p className="hint">No documents yet.</p>
      ) : null}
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
