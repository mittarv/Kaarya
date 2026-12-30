import { Upload } from "lucide-react";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  documentRowHighlightStatus,
  formatMissingRequiredDocumentsError,
  missingRequiredDocuments,
  profileChangeStatusClass,
  runDocumentUploadQueue,
  type NamedUploadQueueItem,
} from "../lib/employee-profile-sections";
import type { EmployeeDocument } from "../lib/types";
import Button from "./Button";
import {
  DocumentRemoveButton,
  DocumentViewButton,
  useEmployeeDocumentPreview,
} from "./EmployeeDocumentModal";
import { ProfileStatusBadges, type ProfileSectionBadge } from "./EmployeeProfileChrome";
import {
  DocumentLoadError,
  filterNamedDocuments,
  isAbortError,
  loadErrorMessage,
  namedDocumentsViewState,
} from "./DocumentLoadError";
import FilePicker from "./FilePicker";
import FromEntityTag from "./FromEntityTag";

export const resolveNamedDocumentTitle = (enteredName: string, fileName: string): string => {
  const trimmed = enteredName.trim();
  if (trimmed) return trimmed;
  const baseName = fileName
    .trim()
    .replace(/\.[^.]+$/, "")
    .trim();
  if (baseName.length >= 2) return baseName;
  const fullName = fileName.trim();
  return fullName.length >= 2 ? fullName : "Document";
};

type QuickDocumentSlot = {
  title: string;
  required?: boolean;
};

export type OrgNamedDocumentsHandle = {
  validateRequired: () => string | null;
  hasPendingFiles: () => boolean;
  uploadPending: () => Promise<boolean>;
};

const OrgNamedDocuments = forwardRef<
  OrgNamedDocumentsHandle,
  {
    endpoint: string;
    canEdit: boolean;
    editing?: boolean;
    canUpload?: boolean;
    canDelete?: boolean;
    canView?: boolean;
    documentType?: string;
    includeTypes?: string[];
    initialDocuments?: EmployeeDocument[] | null;
    onLoaded?: (documents: EmployeeDocument[]) => void;
    onChanged?: () => void;
    onPendingChange?: (hasPending: boolean) => void;
    title?: string;
    hint?: string;
    quickDocuments?: QuickDocumentSlot[];
    statusBadges?: ReadonlyArray<ProfileSectionBadge>;
    showRejectedHighlight?: boolean;
    approvedDocumentIds?: ReadonlySet<string>;
  }
>(function OrgNamedDocuments(
  {
    endpoint,
    canEdit,
    editing = false,
    canUpload,
    canDelete,
    canView = true,
    documentType = "other",
    includeTypes,
    initialDocuments,
    onLoaded,
    onChanged,
    onPendingChange,
    title,
    hint,
    quickDocuments,
    statusBadges,
    showRejectedHighlight = true,
    approvedDocumentIds,
  },
  ref,
) {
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
  const [quickFiles, setQuickFiles] = useState<Record<string, File | null>>({});
  const [uploading, setUploading] = useState(false);
  const { showUploadControls, allowUpload, allowDelete, resolvedHint } = namedDocumentsViewState({
    canEdit,
    editing,
    canUpload,
    canDelete,
    hint,
    hasQuickDocuments: Boolean(quickDocuments?.length),
  });
  const allowView = canView;
  const rawDocumentsRef = useRef<EmployeeDocument[]>(initialDocuments ?? []);
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  const onChangedRef = useRef(onChanged);
  onChangedRef.current = onChanged;
  const onPendingChangeRef = useRef(onPendingChange);
  onPendingChangeRef.current = onPendingChange;
  const retryAbortRef = useRef<AbortController | null>(null);
  const { openPreview, previewModal } = useEmployeeDocumentPreview<EmployeeDocument>(
    (doc) => `${endpoint}/${doc.id}/download`,
    showError,
  );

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

  useEffect(() => {
    if (!editing) {
      setName("");
      setFile(null);
      setQuickFiles({});
    }
  }, [editing]);

  const hasStagedPending =
    allowUpload &&
    Boolean(Object.values(quickFiles).some(Boolean) || file || name.trim().length > 0);

  useEffect(() => {
    onPendingChangeRef.current?.(hasStagedPending);
  }, [hasStagedPending]);

  const postDocument = async (docFile: File, docTitle: string) => {
    const form = new FormData();
    form.append("document", docFile);
    form.append("title", docTitle);
    form.append("documentType", documentType);
    await api(endpoint, { method: "POST", body: form });
  };

  const upload = async (): Promise<boolean> => {
    if (!allowUpload) return false;
    const titleValue = name.trim();
    const queue: Array<NamedUploadQueueItem<File>> = [];

    if (quickDocuments?.length) {
      for (const slot of quickDocuments) {
        const picked = quickFiles[slot.title];
        if (picked) {
          queue.push({ kind: "quick", slotTitle: slot.title, file: picked, title: slot.title });
        }
      }
      if (file || titleValue) {
        if (!file) {
          showError("Choose a file to upload.");
          return false;
        }
        const resolvedTitle = resolveNamedDocumentTitle(titleValue, file.name);
        if (resolvedTitle.length < 2) {
          showError("Enter a document name.");
          return false;
        }
        queue.push({ kind: "other", file, title: resolvedTitle });
      }
      if (!queue.length) {
        showError("Choose a file to upload.");
        return false;
      }
    } else {
      if (!file) {
        showError("Choose a file to upload.");
        return false;
      }
      const resolvedTitle = resolveNamedDocumentTitle(titleValue, file.name);
      if (resolvedTitle.length < 2) {
        showError("Enter a document name.");
        return false;
      }
      queue.push({ kind: "other", file, title: resolvedTitle });
    }

    setUploading(true);
    try {
      // Clear each staged item immediately after its upload succeeds so retrying after
      // a partial failure never posts already-uploaded documents a second time.
      const result = await runDocumentUploadQueue(
        queue,
        (item) => postDocument(item.file, item.title),
        (item) => {
          if (item.kind === "quick") {
            setQuickFiles((prev) => {
              if (!prev[item.slotTitle]) return prev;
              const next = { ...prev };
              delete next[item.slotTitle];
              return next;
            });
          } else {
            setName("");
            setFile(null);
          }
        },
      );
      if (result.uploadedCount > 0) {
        await load();
        onChangedRef.current?.();
      }
      if (result.error) {
        showError(
          result.error instanceof Error ? result.error.message : "Could not upload document.",
        );
        return false;
      }
      showSuccess(queue.length > 1 ? "Documents uploaded." : "Document uploaded.");
      return true;
    } finally {
      setUploading(false);
    }
  };

  useImperativeHandle(ref, () => ({
    validateRequired: () => {
      if (!allowUpload || !canView || !quickDocuments?.length) return null;
      const requiredTitles = quickDocuments
        .filter((slot) => slot.required)
        .map((slot) => slot.title);
      if (!requiredTitles.length) return null;
      const stagedTitles = quickDocuments
        .filter((slot) => slot.required && Boolean(quickFiles[slot.title]))
        .map((slot) => slot.title);
      const missing = missingRequiredDocuments(documents, requiredTitles, stagedTitles);
      return formatMissingRequiredDocumentsError(missing);
    },
    hasPendingFiles: () =>
      Boolean(Object.values(quickFiles).some(Boolean) || file || name.trim().length > 0),
    uploadPending: async () => {
      if (!allowUpload) return true;
      if (!Object.values(quickFiles).some(Boolean) && !file && !name.trim()) return true;
      return upload();
    },
  }));

  const remove = async (id: string) => {
    try {
      await api(`${endpoint}/${id}`, { method: "DELETE" });
      const nextRaw = rawDocumentsRef.current.filter((row) => row.id !== id);
      rawDocumentsRef.current = nextRaw;
      setDocuments((current) => current.filter((row) => row.id !== id));
      onLoadedRef.current?.(nextRaw);
      onChangedRef.current?.();
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not remove document.");
    }
  };

  return (
    <div className={`named-documents${allowUpload ? "" : " is-readonly"}`}>
      {title || resolvedHint || statusBadges?.length ? (
        <div className="employee-profile-subhead named-documents-head">
          <div>
            {title ? <h3>{title}</h3> : null}
            {resolvedHint ? (
              <p className={title ? "hint" : "hint employee-profile-intro"}>{resolvedHint}</p>
            ) : null}
          </div>
          {statusBadges?.length ? (
            <div className="employee-profile-panel-actions">
              <ProfileStatusBadges badges={statusBadges} editing={editing} />
            </div>
          ) : null}
        </div>
      ) : null}
      {loading ? <p className="hint">Loading documents…</p> : null}
      {!loading && loadError ? (
        <DocumentLoadError message={loadError} onRetry={() => void load()} />
      ) : null}
      {documents.map((row) => {
        const rowStatusClass = profileChangeStatusClass(
          documentRowHighlightStatus(row, {
            includeRejected: showRejectedHighlight,
            approvedIds: approvedDocumentIds,
          }),
        );
        return (
          <div
            key={row.id}
            className={`named-documents-row${rowStatusClass ? ` ${rowStatusClass}` : ""}`}
          >
            <span className="named-documents-row-copy">
              <strong>
                {row.title} <FromEntityTag name={row.fromEntity} />
              </strong>
              <span>{row.fileName}</span>
            </span>
            {allowView || (allowDelete && !row.fromEntity) ? (
              <div className="named-documents-row-actions">
                {allowView ? (
                  <DocumentViewButton
                    onClick={() => void openPreview(row)}
                    ariaLabel={`View ${row.title}`}
                  />
                ) : null}
                {allowDelete && !row.fromEntity ? (
                  <DocumentRemoveButton
                    onClick={() => void remove(row.id)}
                    ariaLabel={`Remove ${row.title}`}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
      {!loading &&
      !loadError &&
      documents.length === 0 &&
      (!quickDocuments?.length || !showUploadControls) ? (
        <p className="hint">No documents yet.</p>
      ) : null}
      {showUploadControls && quickDocuments?.length ? (
        <>
          <div className="named-documents-quick-grid">
            {quickDocuments.map((slot) => (
              <div key={slot.title} className="named-documents-slot">
                <span className="named-documents-slot-label">
                  {slot.title}
                  {slot.required ? (
                    <span className="req" aria-hidden="true">
                      *
                    </span>
                  ) : null}
                </span>
                <FilePicker
                  accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png"
                  file={quickFiles[slot.title] ?? null}
                  onChange={(picked) =>
                    setQuickFiles((prev) => ({
                      ...prev,
                      [slot.title]: picked,
                    }))
                  }
                  disabled={!allowUpload || uploading}
                  label="Upload Document"
                  hint="PDF, Word, PNG Or JPG"
                />
              </div>
            ))}
          </div>
          <div className="named-documents-other-head">
            <h4>Other Documents</h4>
            <p className="hint">
              Add other documents with a name and a file. Identity, bank, and social security files
              stay in their own groups.
            </p>
          </div>
          <div className="named-documents-other-grid">
            <label className="named-documents-field">
              <span>Document Name</span>
              <input
                value={name}
                readOnly={!allowUpload || uploading}
                tabIndex={allowUpload ? undefined : -1}
                onChange={(event) => setName(event.target.value)}
                maxLength={191}
                placeholder="Enter Name"
              />
            </label>
            <div className="named-documents-field">
              <FilePicker
                accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png"
                file={file}
                onChange={setFile}
                disabled={!allowUpload || uploading}
                label="Upload Document"
                hint="PDF, Word, PNG Or JPG"
              />
            </div>
          </div>
          <div className="named-documents-footer">
            <Button
              type="button"
              onClick={() => void upload()}
              disabled={!allowUpload || uploading}
            >
              <Upload size={14} /> {uploading ? "Uploading…" : "Add documents"}
            </Button>
          </div>
        </>
      ) : null}
      {showUploadControls && !quickDocuments?.length ? (
        <div className="named-documents-form">
          <label className="named-documents-field">
            Document name
            <input
              value={name}
              readOnly={!allowUpload || uploading}
              tabIndex={allowUpload ? undefined : -1}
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
              disabled={!allowUpload || uploading}
              label="Upload file"
            />
          </div>
          <div className="named-documents-actions">
            <Button
              type="button"
              onClick={() => void upload()}
              disabled={!allowUpload || uploading}
            >
              <Upload size={14} /> {uploading ? "Uploading…" : "Add document"}
            </Button>
          </div>
        </div>
      ) : null}
      {previewModal}
    </div>
  );
});

export default OrgNamedDocuments;
