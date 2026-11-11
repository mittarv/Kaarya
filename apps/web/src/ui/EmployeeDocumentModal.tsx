import DOMPurify from "dompurify";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useBodyScrollLock } from "../lib/useBodyScrollLock";
import { displayDate } from "../lib/profile-display";
import type { EmployeeDocument } from "../lib/types";
import Button from "./Button";
import LoadingMark from "./LoadingMark";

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
                <span className="doc-meta-dot" aria-hidden>
                  •
                </span>
                <span className="doc-meta-item">
                  Uploaded {displayDate(document.uploadedAt.slice(0, 10))}
                </span>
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
              Uploaded {displayDate(document.uploadedAt.slice(0, 10))}
              {document.uploadedBy ? ` by ${document.uploadedBy.name}` : ""}
            </span>
          </div>
        </footer>
      </div>
    </div>,
    globalThis.document.body,
  );
}
