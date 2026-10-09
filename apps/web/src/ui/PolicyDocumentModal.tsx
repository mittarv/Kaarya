import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import Button from "./Button";
import { useBodyScrollLock } from "../lib/useBodyScrollLock";

export type PolicyDocumentPreview = {
  title: string;
  fileName: string | null;
  mimeType: string | null;
  blobUrl: string | null;
  externalUrl: string | null;
  bodyText: string | null;
};

type Props = {
  document: PolicyDocumentPreview;
  onClose: () => void;
  onDownload: () => void;
};

const canInlinePreview = (mimeType: string | null, fileName: string | null) => {
  const mime = (mimeType || "").toLowerCase();
  const name = (fileName || "").toLowerCase();
  if (mime.startsWith("image/") || mime === "application/pdf" || mime === "text/plain") {
    return true;
  }
  if (/\.(png|jpe?g|gif|webp|pdf|txt)$/i.test(name)) return true;
  return false;
};

export default function PolicyDocumentModal({ document, onClose, onDownload }: Props) {
  useBodyScrollLock(Boolean(document));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  const previewable =
    Boolean(document.blobUrl) && canInlinePreview(document.mimeType, document.fileName);
  const isImage =
    (document.mimeType || "").startsWith("image/") ||
    /\.(png|jpe?g|gif|webp)$/i.test(document.fileName || "");

  return createPortal(
    <div className="guide-overlay is-preview-modal" role="presentation" onClick={onClose}>
      <div
        className="guide-modal policy-document-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="policy-document-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="guide-modal-head">
          <div>
            <h2 id="policy-document-title">{document.title}</h2>
            <p className="hint">
              {document.fileName ||
                (document.externalUrl
                  ? "External link"
                  : document.bodyText
                    ? "Text policy"
                    : "Document")}
            </p>
          </div>
          <button type="button" className="guide-modal-close" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="policy-document-preview">
          {document.externalUrl ? (
            <div className="policy-document-fallback">
              <p>This policy points to an external link. Preview opens in a new tab.</p>
              <a href={document.externalUrl} target="_blank" rel="noreferrer">
                {document.externalUrl}
              </a>
            </div>
          ) : null}

          {document.bodyText && !document.blobUrl && !document.externalUrl ? (
            <pre className="policy-document-body">{document.bodyText}</pre>
          ) : null}

          {previewable && document.blobUrl && isImage ? (
            <img src={document.blobUrl} alt={document.fileName || "Policy document"} />
          ) : null}

          {previewable && document.blobUrl && !isImage ? (
            <iframe
              title={document.fileName || "Policy preview"}
              src={document.blobUrl}
              className="policy-document-frame"
            />
          ) : null}

          {document.blobUrl && !previewable ? (
            <div className="policy-document-fallback">
              <p>
                Inline preview is not available for this file type
                {document.fileName ? ` (${document.fileName})` : ""}. Download to open it locally.
              </p>
            </div>
          ) : null}
        </div>

        <div className="form-save-actions">
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          {document.externalUrl ? (
            <Button
              type="button"
              onClick={() => window.open(document.externalUrl!, "_blank", "noopener,noreferrer")}
            >
              Open link
            </Button>
          ) : (
            <Button type="button" onClick={onDownload}>
              Download
            </Button>
          )}
        </div>
      </div>
    </div>,
    globalThis.document.body,
  );
}
