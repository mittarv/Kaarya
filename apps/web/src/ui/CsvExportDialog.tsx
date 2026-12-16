import { useEffect, useState } from "react";
import FieldLabel from "./FieldLabel";

export const csvDownloadName = (raw: string, fallback: string) => {
  const cleaned = raw
    .trim()
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\.csv$/i, "")
    .trim();
  const base = cleaned || fallback.replace(/\.csv$/i, "");
  return `${base}.csv`;
};

export default function CsvExportDialog({
  open,
  defaultName,
  description,
  busy = false,
  onClose,
  onDownload,
}: {
  open: boolean;
  defaultName: string;
  description?: string;
  busy?: boolean;
  onClose: () => void;
  onDownload: (fileName: string) => void;
}) {
  const [name, setName] = useState(defaultName);

  useEffect(() => {
    if (open) {
      setName(defaultName.replace(/\.csv$/i, ""));
    }
  }, [open, defaultName]);

  if (!open) return null;

  return (
    <div className="csv-export-overlay" role="presentation" onClick={onClose}>
      <form
        className="csv-export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="csv-export-title"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          onDownload(csvDownloadName(name, defaultName));
        }}
      >
        <h2 id="csv-export-title">Download CSV</h2>
        {description ? <p className="muted">{description}</p> : null}
        {/* <p>Choose the file name, then download.</p> */}
        <label>
          <FieldLabel required>File name</FieldLabel>
          <span className="csv-export-name">
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
              required
            />
            <span className="csv-export-ext">.csv</span>
          </span>
        </label>
        <div className="csv-export-actions">
          <button type="button" className="btn ghost btn-sm" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-sm" disabled={busy || !name.trim()}>
            {busy ? "Downloading…" : "Download"}
          </button>
        </div>
      </form>
    </div>
  );
}
