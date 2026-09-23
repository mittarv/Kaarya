import AdminModal from "../../ui/AdminModal";
import Button from "../../ui/Button";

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
  const previewable =
    Boolean(document.blobUrl) && canInlinePreview(document.mimeType, document.fileName);
  const isImage =
    (document.mimeType || "").startsWith("image/") ||
    /\.(png|jpe?g|gif|webp)$/i.test(document.fileName || "");

  return (
    <AdminModal
      title={document.title}
      subtitle={
        document.fileName ||
        (document.externalUrl ? "External link" : document.bodyText ? "Text policy" : "Document")
      }
      size="xl"
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="ghost" onClick={onClose}>
            Close
          </Button>
          {document.externalUrl ? (
            <Button
              type="button"
              className="admin-btn-primary"
              onClick={() => window.open(document.externalUrl!, "_blank", "noopener,noreferrer")}
            >
              Open link
            </Button>
          ) : (
            <Button type="button" className="admin-btn-primary" onClick={onDownload}>
              Download
            </Button>
          )}
        </>
      }
    >
      <div className="policy-document-preview">
        {document.externalUrl ? (
          <div className="policy-document-fallback">
            <p>This policy points to an external link. Open it in a new tab to preview.</p>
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
    </AdminModal>
  );
}
