import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Download, FileText, X } from "lucide-react";
import { useAppSnackbar } from "../lib/app-snackbar";
import { downloadFromApi, fetchFromApi } from "../lib/payroll";
import Button from "./Button";
import LoadingMark from "./LoadingMark";
import { useModalLayer } from "./modal-layer";

export type PayslipPdf = { path: string; title: string; period: string; fileName: string };

/** Opens a payslip PDF in the side drawer. */
export default function PayslipPdfDrawer({
  pdf,
  onClose,
}: {
  pdf: PayslipPdf;
  onClose: () => void;
}) {
  const { showError } = useAppSnackbar();
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const isTopLayer = useModalLayer(true);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;
    setUrl(null);
    setError(null);
    fetchFromApi(pdf.path, { signal: controller.signal })
      .then((res) => res.blob())
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not open the payslip.");
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [pdf.path]);

  useEffect(() => {
    const previous = document.activeElement;
    closeRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isTopLayer()) onCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, [isTopLayer]);

  const download = async () => {
    setDownloading(true);
    try {
      await downloadFromApi(pdf.path, pdf.fileName);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download payslip.");
    } finally {
      setDownloading(false);
    }
  };

  return createPortal(
    <div className="payrun-drawer-overlay" onClick={onClose}>
      <aside
        className="payrun-drawer is-payslip-sheet is-payslip-file"
        role="dialog"
        aria-modal="true"
        aria-label={`${pdf.title}, ${pdf.period} payslip`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="payrun-drawer-head">
          <div>
            <strong>{pdf.title}</strong>
            <span>{pdf.period}</span>
          </div>
          <div className="payrun-drawer-actions">
            <Button onClick={() => void download()} disabled={downloading || !url}>
              <Download size={15} aria-hidden /> {downloading ? "Downloading…" : "Download PDF"}
            </Button>
            <button
              ref={closeRef}
              type="button"
              className="payrun-icon-btn"
              onClick={onClose}
              aria-label="Close"
            >
              <X size={18} />
            </button>
          </div>
        </header>
        <div className="payrun-drawer-body payslip-pdf-body">
          {url && navigator.pdfViewerEnabled === false ? (
            <div className="payrun-empty">
              <FileText size={28} aria-hidden />
              <h3>This browser cannot show PDFs here</h3>
              <p>Open the payslip to see it exactly as it was uploaded.</p>
              <a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer">
                Open payslip
              </a>
            </div>
          ) : url ? (
            <iframe
              title={`${pdf.title}, ${pdf.period} payslip`}
              src={`${url}#navpanes=0&view=FitH`}
            />
          ) : error ? (
            <div className="payrun-empty" role="alert">
              <AlertTriangle size={28} aria-hidden />
              <h3>Payslip could not be opened</h3>
              <p>{error}</p>
            </div>
          ) : (
            <LoadingMark label="Opening payslip" />
          )}
        </div>
      </aside>
    </div>,
    document.body,
  );
}
