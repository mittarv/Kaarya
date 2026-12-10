import DOMPurify from "dompurify";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  BookOpen,
  Download,
  ExternalLink,
  Eye,
  FileText,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import { getToken } from "../lib/auth";
import { readRequestOrganizationId } from "../lib/org-routes";
import { useBodyScrollLock } from "../lib/useBodyScrollLock";
import { displayDate } from "../lib/profile-display";
import type { EmployeeDocument } from "../lib/types";
import Button from "./Button";
import LoadingMark from "./LoadingMark";

const buildDocumentAuthHeaders = () => {
  const token = getToken();
  const orgId = readRequestOrganizationId();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (orgId) headers["x-organization-id"] = orgId;
  return headers;
};

const downloadFileName = (doc: Pick<EmployeeDocument, "title" | "fileName">) => {
  if (doc.fileName) return doc.fileName;
  return doc.title || "document";
};

/** Shared View action button matching the project-wide document preview trigger. */
export function DocumentViewButton({
  onClick,
  ariaLabel = "View document",
  title = "View document",
}: {
  onClick: () => void;
  ariaLabel?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="doc-table-btn is-view"
      onClick={onClick}
      aria-label={ariaLabel}
      title={title}
    >
      <Eye size={13} aria-hidden />
      <span>View</span>
    </button>
  );
}

/** Shared Remove action button matching `DocumentViewButton` typography and size. */
export function DocumentRemoveButton({
  onClick,
  ariaLabel = "Remove document",
  title = "Remove document",
}: {
  onClick: () => void;
  ariaLabel?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      className="doc-table-btn is-delete"
      onClick={onClick}
      aria-label={ariaLabel}
      title={title}
    >
      <Trash2 size={13} aria-hidden />
      <span>Remove</span>
    </button>
  );
}

/**
 * Reusable controller that fetches authenticated document blobs, manages object URLs,
 * and renders the shared `EmployeeDocumentModal` for preview, download, and new-tab view.
 */
export function useEmployeeDocumentPreview<T extends EmployeeDocument = EmployeeDocument>(
  getDownloadUrl: (doc: T) => string,
  onError?: (message: string) => void,
) {
  const [previewDoc, setPreviewDoc] = useState<T | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const requestRef = useRef(0);
  const getDownloadUrlRef = useRef(getDownloadUrl);
  getDownloadUrlRef.current = getDownloadUrl;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const revokeBlobUrl = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
  }, []);

  const closePreview = useCallback(() => {
    requestRef.current += 1;
    revokeBlobUrl();
    setPreviewDoc(null);
    setBlobUrl(null);
    setLoading(false);
    setError(null);
  }, [revokeBlobUrl]);

  useEffect(() => () => revokeBlobUrl(), [revokeBlobUrl]);

  const fetchDocumentBlob = useCallback(async (doc: T, inline: boolean) => {
    const baseUrl = getDownloadUrlRef.current(doc);
    const separator = baseUrl.includes("?") ? "&" : "?";
    const url = inline ? `${baseUrl}${separator}inline=1` : baseUrl;
    const response = await fetch(url, {
      headers: buildDocumentAuthHeaders(),
      credentials: "include",
      cache: "no-store",
    });
    const contentType = response.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      throw new Error(
        body?.message || (inline ? "Could not preview document." : "Could not download document."),
      );
    }
    if (!response.ok || contentType.includes("text/html")) {
      throw new Error(
        response.status === 404 || contentType.includes("text/html")
          ? "Document file not found."
          : inline
            ? "Could not preview document."
            : "Could not download document.",
      );
    }
    const raw = await response.blob();
    return doc.mimeType ? new Blob([raw], { type: doc.mimeType }) : raw;
  }, []);

  const openPreview = useCallback(
    async (doc: T) => {
      const requestId = requestRef.current + 1;
      requestRef.current = requestId;
      setPreviewDoc(doc);
      setLoading(true);
      setError(null);
      revokeBlobUrl();
      setBlobUrl(null);
      try {
        const typedBlob = await fetchDocumentBlob(doc, true);
        if (requestId !== requestRef.current) return;
        const nextUrl = URL.createObjectURL(typedBlob);
        if (requestId !== requestRef.current) {
          URL.revokeObjectURL(nextUrl);
          return;
        }
        revokeBlobUrl();
        blobUrlRef.current = nextUrl;
        setBlobUrl(nextUrl);
      } catch (err) {
        if (requestId !== requestRef.current) return;
        const message = err instanceof Error ? err.message : "Could not preview document.";
        setError(message);
        onErrorRef.current?.(message);
      } finally {
        if (requestId === requestRef.current) {
          setLoading(false);
        }
      }
    },
    [fetchDocumentBlob, revokeBlobUrl],
  );

  const downloadDocument = useCallback(
    async (doc: T) => {
      try {
        const typedBlob = await fetchDocumentBlob(doc, false);
        const url = URL.createObjectURL(typedBlob);
        const anchor = globalThis.document.createElement("a");
        anchor.href = url;
        anchor.download = downloadFileName(doc);
        anchor.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        onErrorRef.current?.(err instanceof Error ? err.message : "Could not download document.");
      }
    },
    [fetchDocumentBlob],
  );

  const openInNewTab = useCallback(
    async (doc: T) => {
      if (blobUrlRef.current) {
        window.open(blobUrlRef.current, "_blank", "noopener,noreferrer");
        return;
      }
      try {
        const typedBlob = await fetchDocumentBlob(doc, true);
        const url = URL.createObjectURL(typedBlob);
        window.open(url, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      } catch (err) {
        onErrorRef.current?.(
          err instanceof Error ? err.message : "Could not open document in new tab.",
        );
      }
    },
    [fetchDocumentBlob],
  );

  const previewModal = previewDoc ? (
    <EmployeeDocumentModal
      document={previewDoc}
      blobUrl={blobUrl}
      loading={loading}
      error={error}
      onClose={closePreview}
      onDownload={() => void downloadDocument(previewDoc)}
      onRetry={() => void openPreview(previewDoc)}
      onOpenInNewTab={() => void openInNewTab(previewDoc)}
    />
  ) : null;

  return { openPreview, closePreview, previewModal };
}

export type EmployeeDocumentModalProps = {
  document: EmployeeDocument;
  blobUrl: string | null;
  loading: boolean;
  error?: string | null;
  onClose: () => void;
  onDownload: () => void;
  onRetry?: () => void;
  onOpenInNewTab?: () => void;
  /** Profile details shown beside the preview so a verifier can compare them. */
  relatedFields?: Array<{ key: string; label: string; value: string | null }>;
};

const formatFileSize = (bytes?: number | null) => {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const isImageFile = (mime?: string | null, fileName?: string | null) => {
  const m = (mime || "").toLowerCase();
  const f = (fileName || "").toLowerCase();
  return m.startsWith("image/") || /\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(f);
};

const isPdfFile = (mime?: string | null, fileName?: string | null) => {
  const m = (mime || "").toLowerCase();
  const f = (fileName || "").toLowerCase();
  return m === "application/pdf" || /\.pdf$/i.test(f);
};

const isDocxFile = (mime?: string | null, fileName?: string | null) => {
  const m = (mime || "").toLowerCase();
  const f = (fileName || "").toLowerCase();
  return (
    m === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    f.endsWith(".docx")
  );
};

const isTextFile = (mime?: string | null, fileName?: string | null) => {
  const m = (mime || "").toLowerCase();
  const f = (fileName || "").toLowerCase();
  return m.startsWith("text/") || f.endsWith(".txt");
};

const sanitizeDocHtml = (html: string) =>
  DOMPurify.sanitize(html, {
    FORBID_TAGS: ["base", "form", "iframe", "math", "object", "style", "svg"],
  });

export default function EmployeeDocumentModal({
  document,
  blobUrl,
  loading,
  error,
  onClose,
  onDownload,
  onRetry,
  onOpenInNewTab,
  relatedFields,
}: EmployeeDocumentModalProps) {
  useBodyScrollLock(Boolean(document));

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const formattedSize = formatFileSize(document.fileSize);
  const isImage = isImageFile(document.mimeType, document.fileName);
  const isPdf = isPdfFile(document.mimeType, document.fileName);
  const isDocx = isDocxFile(document.mimeType, document.fileName);
  const isText = isTextFile(document.mimeType, document.fileName);
  const [richHtml, setRichHtml] = useState<string | null>(null);
  const [plainText, setPlainText] = useState<string | null>(null);
  const [convertError, setConvertError] = useState<string | null>(null);
  const ext = document.fileName.includes(".")
    ? document.fileName.slice(document.fileName.lastIndexOf("."))
    : "";

  useEffect(() => {
    setRichHtml(null);
    setPlainText(null);
    setConvertError(null);
    if (!blobUrl || (!isDocx && !isText)) {
      return;
    }
    let cancelled = false;
    const load = async () => {
      const response = await fetch(blobUrl);
      if (isText) {
        const text = await response.text();
        if (!cancelled) setPlainText(text);
        return;
      }
      const buffer = await response.arrayBuffer();
      const loaded = await import("mammoth");
      const result = await loaded.default.convertToHtml({ arrayBuffer: buffer });
      if (!cancelled) setRichHtml(sanitizeDocHtml(result.value));
    };
    void load().catch((err: unknown) => {
      if (!cancelled) {
        setConvertError(err instanceof Error ? err.message : "Could not open this document.");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [blobUrl, isDocx, isText]);

  const openInNewTab = () => {
    if (blobUrl) {
      window.open(blobUrl, "_blank", "noopener,noreferrer");
    } else if (onOpenInNewTab) {
      onOpenInNewTab();
    }
  };

  return createPortal(
    <div
      className="guide-overlay is-preview-modal employee-doc-preview-overlay"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="guide-modal employee-document-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="employee-doc-title"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header with Title, metadata, and sleek toolbar actions */}
        <header className="employee-doc-modal-head">
          <div className="employee-doc-modal-head-left">
            <div className="employee-doc-head-icon" aria-hidden>
              {document.documentType === "id_proof" ? (
                <ShieldCheck size={18} />
              ) : document.documentType === "education_certificate" ? (
                <BookOpen size={18} />
              ) : (
                <FileText size={18} />
              )}
            </div>

            <div className="employee-doc-head-info">
              <div className="employee-doc-head-title-row">
                <h2 id="employee-doc-title" className="employee-doc-head-title">
                  {document.title}
                </h2>
              </div>

              <div className="employee-doc-head-meta">
                <span className="doc-meta-item doc-meta-type">
                  {document.documentTypeLabel || document.documentType}
                </span>
                <span className="doc-meta-dot" aria-hidden>
                  •
                </span>
                <span className="doc-meta-item doc-meta-filename" title={document.fileName}>
                  {document.fileName}
                </span>
                {formattedSize ? (
                  <>
                    <span className="doc-meta-dot" aria-hidden>
                      •
                    </span>
                    <span className="doc-meta-item">{formattedSize}</span>
                  </>
                ) : null}
                {document.uploadedAt ? (
                  <>
                    <span className="doc-meta-dot" aria-hidden>
                      •
                    </span>
                    <span className="doc-meta-item">
                      Uploaded {displayDate(document.uploadedAt.slice(0, 10))}
                    </span>
                  </>
                ) : null}
                {document.expiresOn ? (
                  <>
                    <span className="doc-meta-dot" aria-hidden>
                      •
                    </span>
                    <span className="doc-meta-item">Expires {displayDate(document.expiresOn)}</span>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <div className="employee-doc-modal-head-actions">
            <button
              type="button"
              className="employee-doc-head-btn"
              onClick={openInNewTab}
              title="Open document in new tab"
            >
              <ExternalLink size={14} aria-hidden />
              <span>Open in new tab</span>
            </button>
            <button
              type="button"
              className="employee-doc-head-btn"
              onClick={onDownload}
              title="Download file"
            >
              <Download size={14} aria-hidden />
              <span>Download</span>
            </button>
            <button
              type="button"
              className="employee-doc-head-icon-btn is-close"
              onClick={onClose}
              aria-label="Close document preview"
              title="Close (Esc)"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        </header>

        {/* Preview content area */}
        <div className={`employee-doc-modal-body${relatedFields?.length ? " has-related" : ""}`}>
          {loading ? (
            <div className="employee-doc-preview-loading">
              <LoadingMark label="Loading document preview" />
            </div>
          ) : error ? (
            <div className="employee-doc-preview-error">
              <div className="employee-doc-error-icon" aria-hidden>
                <AlertCircle size={32} />
              </div>
              <h3>Unable to load preview</h3>
              <p className="hint">{error}</p>
              <div className="employee-doc-error-actions">
                {onRetry ? (
                  <Button type="button" variant="ghost" onClick={onRetry}>
                    <RefreshCw size={14} aria-hidden />
                    <span>Try again</span>
                  </Button>
                ) : null}
                <Button type="button" variant="ghost" onClick={openInNewTab}>
                  <ExternalLink size={14} aria-hidden />
                  <span>Open in new tab</span>
                </Button>
                <Button type="button" variant="primary" onClick={onDownload}>
                  <Download size={14} aria-hidden />
                  <span>Download file</span>
                </Button>
              </div>
            </div>
          ) : isImage && blobUrl ? (
            <div className="employee-doc-preview-canvas is-image">
              <img src={blobUrl} alt={document.title} className="employee-doc-preview-image" />
            </div>
          ) : isPdf && blobUrl ? (
            <div className="employee-doc-preview-canvas is-pdf">
              <iframe title={document.title} src={blobUrl} className="employee-doc-preview-frame" />
            </div>
          ) : isText && plainText !== null ? (
            <pre className="employee-doc-preview-text">{plainText}</pre>
          ) : isDocx && richHtml !== null ? (
            <div
              className="employee-doc-preview-html"
              dangerouslySetInnerHTML={{ __html: richHtml }}
            />
          ) : (isDocx || isText) && blobUrl && !convertError ? (
            <div className="employee-doc-preview-loading">
              <LoadingMark label="Loading document preview" />
            </div>
          ) : (
            <div className="employee-doc-preview-fallback">
              <div className="employee-doc-fallback-icon" aria-hidden>
                <FileText size={44} />
              </div>
              <h3>{document.fileName}</h3>
              <p className="hint">
                {convertError ||
                  `Inline preview is not supported for this file format (${ext || "file"}). Download or open in a new tab to view it safely on your device.`}
              </p>
              <div className="employee-doc-error-actions">
                <Button type="button" variant="ghost" onClick={openInNewTab}>
                  <ExternalLink size={14} aria-hidden />
                  <span>Open in new tab</span>
                </Button>
                <Button type="button" variant="primary" onClick={onDownload}>
                  <Download size={14} aria-hidden />
                  <span>Download {document.fileName}</span>
                </Button>
              </div>
            </div>
          )}
          {relatedFields?.length ? (
            <aside className="employee-doc-related" aria-label="Profile details to compare">
              <h3>Profile details</h3>
              <dl>
                {relatedFields.map((field) => (
                  <div key={field.key}>
                    <dt>{field.label}</dt>
                    <dd>{field.value || "—"}</dd>
                  </div>
                ))}
              </dl>
            </aside>
          ) : null}
        </div>

        {/* Footer with file summary */}
        <footer className="employee-doc-modal-footer">
          <div className="employee-doc-footer-meta">
            <span>
              {document.category ? `${document.category} · ` : ""}
              {document.uploadedAt
                ? `Uploaded ${displayDate(document.uploadedAt.slice(0, 10))}`
                : ""}
              {document.uploadedBy ? ` by ${document.uploadedBy.name}` : ""}
            </span>
          </div>
        </footer>
      </div>
    </div>,
    globalThis.document.body,
  );
}
