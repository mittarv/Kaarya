import { useMemo, useRef, useState, type DragEvent } from "react";
import { createPortal } from "react-dom";
import { FileArchive, Pencil, Undo2, Upload, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  FILE_RESULT_LABEL,
  confirmableCount,
  form16Name,
  formatFileSize,
  postWithProgress,
  type Form16Batch,
  type Form16DocumentType,
  type Form16FileResult,
  type Form16Row,
} from "../lib/form16";
import Button from "./Button";
import PagedTable from "./PagedTable";
import ConfirmDialog from "./ConfirmDialog";
import Select from "./Select";

const BASE = "/api/org/payroll/form16";
const MAX_FILES = 1000;
const MAX_BYTES = 500 * 1024 * 1024;

type Filter = "all" | "attention" | Form16FileResult;

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: "all", label: "All" },
  { id: "attention", label: "Needs attention" },
  { id: "matched", label: "Matched" },
  { id: "exists", label: "Already exists" },
  { id: "invalid", label: "Invalid" },
];

const needsAttention = (file: Form16Batch["files"][number]) =>
  !file.removed && (file.result === "unmatched" || file.result === "ambiguous");

const MATCHED_BY: Record<string, string> = {
  pan: "by PAN",
  employee_id: "by Employee ID",
  manual: "by hand",
};

type Props = {
  financialYear: string;
  financialYearLabel: string;
  documentTypes: Array<{ value: Form16DocumentType; label: string }>;
  employees: Form16Row[];
  onClose: () => void;
  onDone: () => void;
};

export default function Form16BulkUpload({
  financialYear,
  financialYearLabel,
  documentTypes,
  employees,
  onClose,
  onDone,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const inputRef = useRef<HTMLInputElement>(null);
  const [documentType, setDocumentType] = useState<Form16DocumentType>("form16_part_a");
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [batch, setBatch] = useState<Form16Batch | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [editing, setEditing] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  const employeeOptions = useMemo(
    () =>
      employees
        .filter((row) => row.eligible)
        .map((row) => ({
          value: row.membershipId,
          label: row.employeeNumber ? `${row.name} (${row.employeeNumber})` : row.name,
          description: row.department ?? undefined,
        })),
    [employees],
  );

  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    const picked = [...list].filter((file) => /\.(pdf|zip)$/i.test(file.name));
    if (picked.length < list.length) showError("Only PDF and ZIP files can be uploaded.");
    setFiles((current) => {
      const seen = new Set(current.map((file) => `${file.name}:${file.size}`));
      return [...current, ...picked.filter((file) => !seen.has(`${file.name}:${file.size}`))];
    });
  };

  const onDrop = (event: DragEvent<HTMLButtonElement>) => {
    event.preventDefault();
    setOver(false);
    addFiles(event.dataTransfer.files);
  };

  const upload = async () => {
    if (!files.length) {
      showError("Choose PDF files or a ZIP file.");
      return;
    }
    if (files.length > MAX_FILES) {
      showError("Upload at most 1,000 files at a time.");
      return;
    }
    if (totalBytes > MAX_BYTES) {
      showError("Upload at most 500 MB at a time.");
      return;
    }
    const body = new FormData();
    body.append("financialYear", financialYear);
    body.append("documentType", documentType);
    for (const file of files) body.append("files", file, file.name);
    setProgress(0);
    try {
      const res = await postWithProgress<{ success: true; data: Form16Batch }>(
        `${BASE}/batches`,
        body,
        setProgress,
      );
      setBatch(res.data);
      setFilter(res.data.files.some(needsAttention) ? "attention" : "all");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not upload the files.");
    } finally {
      setProgress(null);
    }
  };

  const patchFile = async (
    fileId: string,
    change: { membershipId?: string | null; removed?: boolean; replaceExisting?: boolean },
  ) => {
    if (!batch) return;
    setBusy(`file:${fileId}`);
    try {
      const res = await api<{ success: true; data: Form16Batch }>(
        `${BASE}/batches/${batch.id}/files/${fileId}`,
        { method: "PATCH", body: JSON.stringify(change) },
      );
      setBatch(res.data);
      if (change.membershipId !== undefined) {
        setEditing((current) => {
          const next = new Set(current);
          next.delete(fileId);
          return next;
        });
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not update the file.");
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (publish: boolean) => {
    if (!batch) return;
    setBusy(publish ? "publish" : "save");
    try {
      const res = await api<{
        success: true;
        data: {
          created: number;
          failed: Array<{ fileName: string; message: string }>;
          published: number;
          publishFailed: Array<{ message: string }>;
        };
      }>(`${BASE}/batches/${batch.id}/confirm`, {
        method: "POST",
        body: JSON.stringify({ publish }),
      });
      const { created, failed, published, publishFailed } = res.data;
      const skipped = failed.length + publishFailed.length;
      showSuccess(
        publish
          ? `Published ${published} ${form16Name(financialYear)} document${published === 1 ? "" : "s"}. Employees have been notified.${skipped ? ` ${skipped} could not be saved.` : ""}`
          : `Saved ${created} draft${created === 1 ? "" : "s"}. Publish them when you are ready.${skipped ? ` ${skipped} could not be saved.` : ""}`,
      );
      if (failed.length) showError(`${failed[0].fileName}: ${failed[0].message}`);
      onDone();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save the upload.");
    } finally {
      setBusy(null);
    }
  };

  const cancelBatch = async () => {
    if (!batch) {
      onClose();
      return;
    }
    setBusy("cancel");
    try {
      await api(`${BASE}/batches/${batch.id}/cancel`, { method: "POST" });
      onClose();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel the upload.");
    } finally {
      setBusy(null);
      setConfirmClose(false);
    }
  };

  const requestClose = () => {
    if (progress !== null || busy) return;
    if (batch && batch.status === "uploaded") setConfirmClose(true);
    else onClose();
  };

  const counts = useMemo(() => {
    const live = batch?.files ?? [];
    return {
      all: live.length,
      attention: live.filter(needsAttention).length,
      matched: live.filter((file) => !file.removed && file.result === "matched").length,
      exists: live.filter((file) => !file.removed && file.result === "exists").length,
      invalid: live.filter((file) => file.result === "invalid").length,
      unmatched: 0,
      ambiguous: 0,
    } satisfies Record<Filter, number>;
  }, [batch]);

  const visible = (batch?.files ?? []).filter((file) => {
    if (filter === "all") return true;
    if (filter === "attention") return needsAttention(file);
    return file.result === filter && (filter === "invalid" || !file.removed);
  });

  const ready = batch ? confirmableCount(batch) : 0;
  const typeLabel =
    documentTypes.find((row) => row.value === (batch?.documentType ?? documentType))?.label ?? "";

  return createPortal(
    <>
      <div className="payrun-drawer-overlay" onClick={requestClose}>
        <aside
          className="payrun-drawer form16-drawer form16-bulk"
          role="dialog"
          aria-modal="true"
          aria-label={`Bulk upload ${form16Name(financialYear)}`}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="payrun-drawer-head">
            <div>
              <strong>Bulk upload {form16Name(financialYear)}</strong>
              <span>{batch ? `${typeLabel} · ${financialYearLabel}` : financialYearLabel}</span>
            </div>
            <div className="payrun-drawer-actions">
              <button
                type="button"
                className="payrun-icon-btn"
                onClick={requestClose}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
          </header>

          {!batch ? (
            <div className="payrun-drawer-body form16-bulk-start">
              <label className="payrun-field">
                <span>Document type</span>
                <Select
                  value={documentType}
                  onChange={(value) => setDocumentType(value as Form16DocumentType)}
                  options={documentTypes.map((row) => ({ value: row.value, label: row.label }))}
                  aria-label="Document type"
                />
              </label>
              <p className="payrun-muted">
                Files are matched to employees by the PAN or Employee ID in the file name, for
                example <code>ABCDE1234F_2025-26.pdf</code> or <code>EMP-0042_Form16.pdf</code>. You
                can fix anything that does not match before saving.
              </p>
              <div
                className={`file-picker${over ? " is-over" : ""}${files.length ? " has-file" : ""}`}
              >
                <input
                  ref={inputRef}
                  type="file"
                  accept="application/pdf,.pdf,application/zip,.zip"
                  multiple
                  hidden
                  onChange={(event) => {
                    addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  className="file-picker-target"
                  onClick={() => inputRef.current?.click()}
                  onDragOver={(event) => {
                    event.preventDefault();
                    setOver(true);
                  }}
                  onDragLeave={() => setOver(false)}
                  onDrop={onDrop}
                >
                  <span className="file-picker-icon" aria-hidden>
                    <Upload size={18} strokeWidth={2.2} />
                  </span>
                  <span className="file-picker-copy">
                    <strong>
                      {files.length
                        ? `${files.length} file${files.length === 1 ? "" : "s"} selected`
                        : "Choose PDFs or a ZIP file"}
                    </strong>
                    <small>
                      {files.length
                        ? `${formatFileSize(totalBytes)} · Click or drop to add more`
                        : "PDF up to 5 MB each · up to 1,000 files or 500 MB per upload"}
                    </small>
                  </span>
                </button>
              </div>
              {files.length ? (
                <ul className="form16-picked">
                  {files.slice(0, 50).map((file) => (
                    <li key={`${file.name}:${file.size}`}>
                      {/\.zip$/i.test(file.name) ? <FileArchive size={14} aria-hidden /> : null}
                      <span>{file.name}</span>
                      <small>{formatFileSize(file.size)}</small>
                      <button
                        type="button"
                        className="payrun-icon-btn"
                        aria-label={`Remove ${file.name}`}
                        onClick={() => setFiles((current) => current.filter((row) => row !== file))}
                        disabled={progress !== null}
                      >
                        <X size={14} />
                      </button>
                    </li>
                  ))}
                  {files.length > 50 ? (
                    <li className="payrun-muted">and {files.length - 50} more…</li>
                  ) : null}
                </ul>
              ) : null}
              {progress !== null ? (
                <div
                  className="form16-progress"
                  role="progressbar"
                  aria-valuenow={Math.round(progress * 100)}
                >
                  <span style={{ width: `${Math.round(progress * 100)}%` }} />
                  <small>
                    {progress < 1
                      ? `Uploading… ${Math.round(progress * 100)}%`
                      : "Matching files to employees…"}
                  </small>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="payrun-drawer-body form16-review">
              <section className="payrun-stats form16-review-stats">
                <div>
                  <span>Files</span>
                  <strong>{batch.totalFiles}</strong>
                </div>
                <div>
                  <span>Matched</span>
                  <strong>{counts.matched}</strong>
                </div>
                <div>
                  <span>Need attention</span>
                  <strong>{counts.attention}</strong>
                </div>
                <div>
                  <span>Already exist</span>
                  <strong>{counts.exists}</strong>
                </div>
                <div className="is-highlight">
                  <span>Ready to save</span>
                  <strong>{ready}</strong>
                </div>
              </section>

              <div className="payrun-filters" role="tablist" aria-label="File result">
                {FILTERS.map((row) => (
                  <button
                    key={row.id}
                    type="button"
                    role="tab"
                    aria-selected={filter === row.id}
                    className={filter === row.id ? "is-active" : ""}
                    onClick={() => setFilter(row.id)}
                  >
                    {row.label} <span>{counts[row.id]}</span>
                  </button>
                ))}
              </div>

              <PagedTable
                items={visible}
                resetKey={filter}
                itemLabel="files"
                className="payrun-table-wrap"
              >
                {(pageRows) => (
                  <table className="payrun-table data-table form16-review-table">
                    <thead>
                      <tr>
                        <th>File</th>
                        <th>Result</th>
                        <th>Employee</th>
                        <th aria-label="Actions" />
                      </tr>
                    </thead>
                    <tbody>
                      {visible.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="payrun-none">
                            Nothing here.
                          </td>
                        </tr>
                      ) : (
                        pageRows.map((file) => {
                          const pending = busy === `file:${file.id}`;
                          const showPicker =
                            !file.removed &&
                            file.result !== "invalid" &&
                            (needsAttention(file) || editing.has(file.id));
                          return (
                            <tr key={file.id} className={file.removed ? "is-removed" : undefined}>
                              <td>
                                <div className="payrun-person">
                                  <strong className="form16-file-name" title={file.fileName}>
                                    {file.fileName}
                                  </strong>
                                  <span>{formatFileSize(file.fileSize)}</span>
                                </div>
                              </td>
                              <td>
                                <span
                                  className={`form16-result is-${file.removed ? "removed" : file.result}`}
                                >
                                  {file.removed ? "Removed" : FILE_RESULT_LABEL[file.result]}
                                </span>
                                {file.message && !file.removed ? (
                                  <p className="form16-file-message">{file.message}</p>
                                ) : null}
                              </td>
                              <td className="form16-employee-cell">
                                {showPicker ? (
                                  <Select
                                    value={file.employee?.membershipId ?? ""}
                                    onChange={(value) =>
                                      void patchFile(file.id, { membershipId: value || null })
                                    }
                                    options={employeeOptions}
                                    placeholder={
                                      file.candidates.length > 1
                                        ? `Choose (${file.candidates.map((row) => row.name).join(" or ")})`
                                        : "Choose employee"
                                    }
                                    searchable
                                    compact
                                    disabled={pending}
                                    aria-label={`Employee for ${file.fileName}`}
                                  />
                                ) : file.employee ? (
                                  <div className="payrun-person">
                                    <strong>{file.employee.name}</strong>
                                    <span>
                                      {[
                                        file.employee.employeeNumber,
                                        file.matchedBy ? MATCHED_BY[file.matchedBy] : null,
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </span>
                                  </div>
                                ) : (
                                  <span className="payrun-muted">—</span>
                                )}
                              </td>
                              <td className="form16-file-actions">
                                {file.result === "exists" && !file.removed ? (
                                  <label className="checkbox-row">
                                    <input
                                      type="checkbox"
                                      checked={file.replaceExisting}
                                      disabled={pending || /other layout/.test(file.message ?? "")}
                                      onChange={(event) =>
                                        void patchFile(file.id, {
                                          replaceExisting: event.target.checked,
                                        })
                                      }
                                    />
                                    Replace
                                  </label>
                                ) : null}
                                {file.employee && !file.removed && !showPicker ? (
                                  <button
                                    type="button"
                                    className="payrun-icon-btn"
                                    title="Change employee"
                                    aria-label={`Change employee for ${file.fileName}`}
                                    onClick={() =>
                                      setEditing((current) => new Set(current).add(file.id))
                                    }
                                  >
                                    <Pencil size={15} />
                                  </button>
                                ) : null}
                                {file.result !== "invalid" ? (
                                  <button
                                    type="button"
                                    className="payrun-icon-btn"
                                    title={file.removed ? "Restore" : "Remove from upload"}
                                    aria-label={
                                      file.removed
                                        ? `Restore ${file.fileName}`
                                        : `Remove ${file.fileName}`
                                    }
                                    disabled={pending}
                                    onClick={() =>
                                      void patchFile(file.id, { removed: !file.removed })
                                    }
                                  >
                                    {file.removed ? <Undo2 size={15} /> : <X size={15} />}
                                  </button>
                                ) : null}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                )}
              </PagedTable>
            </div>
          )}

          <footer className="payrun-drawer-foot">
            {!batch ? (
              <>
                <Button variant="ghost" onClick={requestClose} disabled={progress !== null}>
                  Cancel
                </Button>
                <Button onClick={() => void upload()} disabled={progress !== null || !files.length}>
                  <Upload size={15} aria-hidden />
                  {progress !== null ? "Uploading…" : "Upload and match"}
                </Button>
              </>
            ) : (
              <>
                <Button
                  variant="ghost"
                  className="payrun-danger"
                  onClick={() => setConfirmClose(true)}
                  disabled={busy !== null}
                >
                  Cancel upload
                </Button>
                <div className="payrun-drawer-actions">
                  <Button
                    variant="ghost"
                    onClick={() => void confirm(false)}
                    disabled={busy !== null || ready === 0}
                  >
                    {busy === "save"
                      ? "Saving…"
                      : `Save ${ready} as draft${ready === 1 ? "" : "s"}`}
                  </Button>
                  <Button
                    onClick={() => void confirm(true)}
                    disabled={busy !== null || ready === 0}
                  >
                    {busy === "publish" ? "Publishing…" : `Save and publish ${ready}`}
                  </Button>
                </div>
              </>
            )}
          </footer>
        </aside>
      </div>

      <ConfirmDialog
        open={confirmClose}
        title="Discard this upload?"
        description="Nothing from this upload has been saved yet. The uploaded files will be deleted."
        danger
        confirmLabel="Discard upload"
        cancelLabel="Keep reviewing"
        busy={busy === "cancel"}
        onConfirm={() => void cancelBatch()}
        onClose={() => setConfirmClose(false)}
      />
    </>,
    document.body,
  );
}
