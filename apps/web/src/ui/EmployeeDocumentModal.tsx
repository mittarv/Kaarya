import { useEffect } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { useBodyScrollLock } from "../lib/useBodyScrollLock";
import { displayDate, displayLabel } from "../lib/profile-display";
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

export default function EmployeeDocumentModal({
  document,
  blobUrl,
  loading,
  error,
  onClose,
  onDownload,
  onRetry,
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
  const ext = document.fileName.includes(".")
    ? document.fileName.slice(document.fileName.lastIndexOf("."))
    : "";

  const openInNewTab = () => {
    if (blobUrl) {
      window.open(blobUrl, "_blank", "noopener,noreferrer");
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
        {/* Header with Back button and Close cross-mark */}
        <header className="employee-doc-modal-head">
          <div className="employee-doc-modal-head-left">
            <button
              type="button"
              className="employee-doc-back-btn"
              onClick={onClose}
              aria-label="Back to documents"
              title="Back to documents"
            >
              <ArrowLeft size={16} aria-hidden />
              <span>Back</span>
            </button>

            <div className="employee-doc-head-info">
              <div className="employee-doc-head-title-row">
                <div className="employee-doc-head-icon" aria-hidden>
                  {document.documentType === "id_proof" ? (
                    <ShieldCheck size={18} />
                  ) : document.documentType === "education_certificate" ? (
                    <BookOpen size={18} />
                  ) : (
                    <FileText size={18} />
                  )}
                </div>
                <h2 id="employee-doc-title" className="employee-doc-head-title">
                  {document.title}
                </h2>
                {document.verificationStatus ? (
                  <span
                    className={`status-pill ${
                      document.verificationStatus === "verified"
                        ? "is-success"
                        : document.verificationStatus === "rejected"
                          ? "is-danger"
                          : "is-attention"
                    }`}
                  >
                    {displayLabel(document.verificationStatus || "unverified", {
                      unverified: "Unverified",
                      pending: "Pending",
                      verified: "Verified",
                      rejected: "Rejected",
                    })}
                  </span>
                ) : null}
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
            <Button
              type="button"
              variant="ghost"
              className="employee-doc-action-btn"
              onClick={onDownload}
              title="Download file"
            >
              <Download size={14} aria-hidden />
              <span className="employee-doc-btn-text">Download</span>
            </Button>
            {blobUrl ? (
              <button
                type="button"
                className="guide-modal-close employee-doc-icon-btn"
                onClick={openInNewTab}
                title="Open in new window"
                aria-label="Open in new window"
              >
                <ExternalLink size={15} aria-hidden />
              </button>
            ) : null}
            <button
              type="button"
              className="guide-modal-close employee-doc-close-btn"
              onClick={onClose}
              aria-label="Close document preview"
              title="Close (Esc)"
            >
              <X size={16} aria-hidden />
            </button>
          </div>
        </header>

        {/* Preview content area */}
        <div className="employee-doc-modal-body">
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
          ) : (
            <div className="employee-doc-preview-fallback">
              <div className="employee-doc-fallback-icon" aria-hidden>
                <FileText size={44} />
              </div>
              <h3>{document.fileName}</h3>
              <p className="hint">
                Inline preview is not supported for this file format ({ext || "file"}). Download to
                view it safely on your device.
              </p>
              <Button type="button" variant="primary" onClick={onDownload}>
                <Download size={14} aria-hidden />
                <span>Download {document.fileName}</span>
              </Button>
            </div>
          )}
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
