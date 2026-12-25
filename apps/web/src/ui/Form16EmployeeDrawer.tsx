import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, RefreshCw, Send, Trash2, Undo2, Upload, X } from "lucide-react";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  DOC_STATUS_LABEL,
  FORM16_SHORT_LABEL,
  FORM16_TYPES,
  form16Name,
  formatFileSize,
  type Form16Document,
  type Form16History,
} from "../lib/form16";
import { downloadFromApi, formatShortDate } from "../lib/payroll";
import Button from "./Button";
import ConfirmDialog from "./ConfirmDialog";
import FilePicker from "./FilePicker";
import FormModal from "./FormModal";
import FromEntityTag from "./FromEntityTag";
import LoadingMark from "./LoadingMark";

const BASE = "/api/org/payroll/form16";

type Props = {
  membershipId: string;
  financialYear: string;
  financialYearLabel: string;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void;
  onUpload: (membershipId: string) => void;
};

export default function Form16EmployeeDrawer({
  membershipId,
  financialYear,
  financialYearLabel,
  canManage,
  onClose,
  onChanged,
  onUpload,
}: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const formName = form16Name(financialYear);
  const [history, setHistory] = useState<Form16History | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<Form16Document | null>(null);
  const [replaceFile, setReplaceFile] = useState<File | null>(null);
  const [replaceReason, setReplaceReason] = useState("");
  const [replacePublish, setReplacePublish] = useState(true);
  const [withdrawTarget, setWithdrawTarget] = useState<Form16Document | null>(null);
  const [withdrawReason, setWithdrawReason] = useState("");
  const [discardTarget, setDiscardTarget] = useState<Form16Document | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<{ success: true; data: Form16History }>(
        `${BASE}/employees/${membershipId}?financialYear=${financialYear}`,
      );
      setHistory(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : `Could not load ${formName} history.`);
      onClose();
    }
  }, [financialYear, formName, membershipId, onClose, showError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !replaceTarget && !withdrawTarget && !discardTarget) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [discardTarget, onClose, replaceTarget, withdrawTarget]);

  const afterChange = (next?: Form16History) => {
    if (next) setHistory(next);
    else void load();
    onChanged();
  };

  const download = async (doc: Form16Document) => {
    setBusy(`download:${doc.id}`);
    try {
      const part =
        doc.documentType === "form16_part_a"
          ? "PartA"
          : doc.documentType === "form16_part_b"
            ? "PartB"
            : "Combined";
      const num = (history?.employee.employeeNumber ?? "").replace(/[^A-Za-z0-9._-]/g, "");
      const empName = (history?.employee.name ?? "").replace(/[^A-Za-z0-9._-]/g, "_");
      const who = [num, empName].filter(Boolean).join("_");
      const version = doc.version > 1 ? `_v${doc.version}` : "";
      const fallbackName = `${["Form130", part, `FY${doc.financialYear}`, who].filter(Boolean).join("_")}${version}.pdf`;
      await downloadFromApi(`${BASE}/documents/${doc.id}/file`, fallbackName);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not download the file.");
    } finally {
      setBusy(null);
    }
  };

  const publish = async (doc: Form16Document) => {
    setBusy(`publish:${doc.id}`);
    try {
      const res = await api<{
        success: true;
        data: { published: number; failed: Array<{ message: string }> };
      }>(`${BASE}/documents/publish`, {
        method: "POST",
        body: JSON.stringify({ documentIds: [doc.id] }),
      });
      if (res.data.failed.length) showError(res.data.failed[0].message);
      else
        showSuccess(
          history?.employee.exited
            ? `${doc.documentLabel} published. Download it and send it to them; former employees are not notified.`
            : `${doc.documentLabel} published. The employee has been notified.`,
        );
      afterChange();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not publish.");
    } finally {
      setBusy(null);
    }
  };

  const discard = async () => {
    if (!discardTarget) return;
    setBusy("discard");
    try {
      const res = await api<{ success: true; data: Form16History }>(
        `${BASE}/documents/${discardTarget.id}`,
        { method: "DELETE" },
      );
      showSuccess("Draft discarded.");
      setDiscardTarget(null);
      afterChange(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not discard the draft.");
    } finally {
      setBusy(null);
    }
  };

  const withdraw = async () => {
    if (!withdrawTarget) return;
    setBusy("withdraw");
    try {
      const res = await api<{ success: true; data: Form16History }>(
        `${BASE}/documents/${withdrawTarget.id}/withdraw`,
        { method: "POST", body: JSON.stringify({ reason: withdrawReason.trim() }) },
      );
      showSuccess(`${withdrawTarget.documentLabel} withdrawn. The employee no longer sees it.`);
      setWithdrawTarget(null);
      setWithdrawReason("");
      afterChange(res.data);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not withdraw.");
    } finally {
      setBusy(null);
    }
  };

  const replace = async () => {
    if (!replaceTarget) return;
    if (!replaceFile) {
      showError("Choose the revised PDF.");
      return;
    }
    if (replaceReason.trim().length < 3) {
      showError("Enter a reason for the re-issue.");
      return;
    }
    setBusy("replace");
    try {
      const body = new FormData();
      body.append("reason", replaceReason.trim());
      body.append("publish", replacePublish ? "true" : "false");
      body.append("file", replaceFile);
      const res = await api<{
        success: true;
        data: { published: boolean; failed: Array<{ message: string }>; history: Form16History };
      }>(`${BASE}/documents/${replaceTarget.id}/replace`, { method: "POST", body });
      if (res.data.failed.length) showError(res.data.failed[0].message);
      else
        showSuccess(
          res.data.published
            ? `Revised ${formName} published. The employee has been notified.`
            : `Revised ${formName} saved as a draft.`,
        );
      setReplaceTarget(null);
      setReplaceFile(null);
      setReplaceReason("");
      afterChange(res.data.history);
    } catch (err) {
      showError(err instanceof Error ? err.message : `Could not upload the revised ${formName}.`);
    } finally {
      setBusy(null);
    }
  };

  const docsOf = (type: string) =>
    (history?.documents ?? []).filter((doc) => doc.documentType === type);

  return createPortal(
    <>
      <div className="payrun-drawer-overlay" onClick={onClose}>
        <aside
          className="payrun-drawer form16-drawer"
          role="dialog"
          aria-modal="true"
          aria-label={`${formName} documents`}
          onClick={(event) => event.stopPropagation()}
        >
          <header className="payrun-drawer-head">
            <div>
              <strong>{history?.employee.name ?? formName}</strong>
              <span>
                {[
                  history?.employee.employeeNumber,
                  history?.employee.department,
                  financialYearLabel,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </div>
            <div className="payrun-drawer-actions">
              {canManage && history?.employee.eligible && !history.employee.exited ? (
                <Button variant="ghost" onClick={() => onUpload(membershipId)}>
                  <Upload size={15} aria-hidden /> Upload
                </Button>
              ) : null}
              <button
                type="button"
                className="payrun-icon-btn"
                onClick={onClose}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>
          </header>
          <div className="payrun-drawer-body">
            {!history ? (
              <LoadingMark label="Loading documents" />
            ) : (
              <div className="form16-history">
                {history.employee.exited ? (
                  <p className="payrun-hint">
                    Former employee. Their {formName} stays on record and can be downloaded here.
                  </p>
                ) : null}
                {!history.employee.hasPan ? (
                  <p className="payrun-hint">
                    No PAN on this employee&apos;s profile, so bulk uploads match them by Employee
                    ID only.
                  </p>
                ) : null}
                {FORM16_TYPES.map((type) => {
                  const docs = docsOf(type);
                  return (
                    <section key={type} className="form16-history-group">
                      <h3>{FORM16_SHORT_LABEL[type]}</h3>
                      {docs.length === 0 ? (
                        <p className="payrun-muted">Not uploaded.</p>
                      ) : (
                        <ul>
                          {docs.map((doc) => (
                            <li key={doc.id} className={`form16-version is-${doc.status}`}>
                              <div className="form16-version-main">
                                <div className="form16-version-title">
                                  <span className={`payrun-status is-${doc.status}`}>
                                    {DOC_STATUS_LABEL[doc.status]}
                                  </span>
                                  <strong>Version {doc.version}</strong>
                                  <FromEntityTag name={doc.fromEntity} />
                                  <span className="payrun-muted">
                                    {doc.fileName} · {formatFileSize(doc.fileSize)}
                                  </span>
                                </div>
                                <p className="payrun-muted">
                                  Uploaded {formatShortDate(doc.uploadedAt)}
                                  {doc.uploadedBy ? ` by ${doc.uploadedBy}` : ""}
                                  {doc.publishedAt
                                    ? ` · Published ${formatShortDate(doc.publishedAt)}${doc.publishedBy ? ` by ${doc.publishedBy}` : ""}`
                                    : ""}
                                  {doc.supersededAt
                                    ? ` · Superseded ${formatShortDate(doc.supersededAt)}`
                                    : ""}
                                </p>
                                {doc.reissueReason ? (
                                  <p className="form16-reason">
                                    Re-issue reason: {doc.reissueReason}
                                  </p>
                                ) : null}
                                {doc.withdrawnReason ? (
                                  <p className="form16-reason is-danger">
                                    Withdrawn {formatShortDate(doc.withdrawnAt)}
                                    {doc.withdrawnBy ? ` by ${doc.withdrawnBy}` : ""}:{" "}
                                    {doc.withdrawnReason}
                                  </p>
                                ) : null}
                              </div>
                              <div className="form16-version-actions">
                                <button
                                  type="button"
                                  className="payrun-icon-btn"
                                  onClick={() => void download(doc)}
                                  disabled={busy === `download:${doc.id}`}
                                  aria-label={`Download version ${doc.version}`}
                                  title="Download PDF"
                                >
                                  <Download size={16} />
                                </button>
                                {canManage && !doc.fromEntity && doc.status === "draft" ? (
                                  <>
                                    <Button
                                      onClick={() => void publish(doc)}
                                      disabled={busy !== null}
                                    >
                                      <Send size={14} aria-hidden />
                                      {busy === `publish:${doc.id}` ? "Publishing…" : "Publish"}
                                    </Button>
                                    <button
                                      type="button"
                                      className="payrun-icon-btn"
                                      onClick={() => setDiscardTarget(doc)}
                                      aria-label="Discard draft"
                                      title="Discard draft"
                                    >
                                      <Trash2 size={16} />
                                    </button>
                                  </>
                                ) : null}
                                {canManage && !doc.fromEntity && doc.status === "published" ? (
                                  <>
                                    <Button
                                      variant="ghost"
                                      onClick={() => {
                                        setReplaceTarget(doc);
                                        setReplaceFile(null);
                                        setReplaceReason("");
                                        setReplacePublish(true);
                                      }}
                                    >
                                      <RefreshCw size={14} aria-hidden /> Replace
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      className="payrun-danger"
                                      onClick={() => {
                                        setWithdrawTarget(doc);
                                        setWithdrawReason("");
                                      }}
                                    >
                                      <Undo2 size={14} aria-hidden /> Withdraw
                                    </Button>
                                  </>
                                ) : null}
                                {canManage && !doc.fromEntity && doc.status === "withdrawn" ? (
                                  <button
                                    type="button"
                                    className="payrun-icon-btn payrun-danger"
                                    onClick={() => setDiscardTarget(doc)}
                                    aria-label="Delete withdrawn document"
                                    title="Delete withdrawn document"
                                  >
                                    <Trash2 size={16} />
                                  </button>
                                ) : null}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      </div>

      <FormModal
        open={replaceTarget !== null}
        title={`Replace ${replaceTarget?.documentLabel ?? formName}`}
        description="The revised PDF becomes a new version. Once published, the employee sees only the latest one; earlier versions stay on record."
        busy={busy === "replace"}
        submitLabel={replacePublish ? "Upload and publish" : "Upload as draft"}
        pinned
        onClose={() => setReplaceTarget(null)}
        onSubmit={replace}
      >
        <FilePicker
          accept="application/pdf,.pdf"
          file={replaceFile}
          onChange={setReplaceFile}
          label="Choose revised PDF"
          hint="PDF up to 5 MB. Password-protected TRACES files are fine."
        />
        <label>
          Reason for re-issue
          <textarea
            className="form16-reason-textarea"
            rows={3}
            maxLength={500}
            value={replaceReason}
            onChange={(event) => setReplaceReason(event.target.value)}
            required
          />
        </label>
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={replacePublish}
            onChange={(event) => setReplacePublish(event.target.checked)}
          />
          Publish now and notify the employee
        </label>
      </FormModal>

      <ConfirmDialog
        open={withdrawTarget !== null}
        title={`Withdraw ${withdrawTarget?.documentLabel ?? formName}?`}
        danger
        confirmLabel="Withdraw"
        busy={busy === "withdraw"}
        confirmDisabled={withdrawReason.trim().length < 3}
        description={
          <div className="form16-dialog-body">
            <p>
              The employee will no longer see this document. The file stays on record for audit.
            </p>
            <div className="form16-reason-field">
              <label htmlFor="form16-withdraw-reason" className="form16-reason-label">
                Reason
              </label>
              <textarea
                id="form16-withdraw-reason"
                className="form16-reason-textarea"
                autoFocus
                rows={5}
                maxLength={500}
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                data-gramm="false"
                data-gramm_editor="false"
                data-enable-grammarly="false"
                value={withdrawReason}
                onChange={(event) => setWithdrawReason(event.target.value)}
                placeholder="For example: uploaded to the wrong employee"
              />
            </div>
          </div>
        }
        onConfirm={() => void withdraw()}
        onClose={() => setWithdrawTarget(null)}
      />

      <ConfirmDialog
        open={discardTarget !== null}
        title={
          discardTarget?.status === "withdrawn"
            ? "Delete this withdrawn document?"
            : "Discard this draft?"
        }
        description={
          discardTarget?.status === "withdrawn"
            ? "The withdrawn document and uploaded file will be permanently removed."
            : "The draft was never visible to the employee. The uploaded file is removed."
        }
        danger
        confirmLabel={discardTarget?.status === "withdrawn" ? "Delete" : "Discard"}
        busy={busy === "discard"}
        onConfirm={() => void discard()}
        onClose={() => setDiscardTarget(null)}
      />
    </>,
    document.body,
  );
}
