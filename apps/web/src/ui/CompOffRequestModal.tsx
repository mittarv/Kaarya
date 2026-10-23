import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import { api } from "../lib/api";
import { useAppSnackbar } from "../lib/app-snackbar";
import { claimableWindow } from "../lib/comp-off";
import { localTodayIso } from "../lib/leave";
import type { CompOffRequest } from "../lib/types";
import FilePicker from "./FilePicker";

const MAX_PROOF_BYTES = 10 * 1024 * 1024;
const PROOF_MIME = new Set(["application/pdf", "image/jpeg", "image/png"]);
const PROOF_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

type Form = { workDate: string; dayPortion: "" | "full" | "half"; reason: string };

const emptyForm = (): Form => ({ workDate: "", dayPortion: "", reason: "" });

export default function CompOffRequestModal({
  open,
  validityDays,
  leaveTypeName,
  onClose,
  onSubmitted,
}: {
  open: boolean;
  validityDays: number;
  leaveTypeName: string;
  onClose: () => void;
  onSubmitted: (row: CompOffRequest) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<Form>(emptyForm);
  const [proof, setProof] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = localTodayIso();
  const claimable = claimableWindow(today, validityDays);

  useEffect(() => {
    if (open) {
      setForm(emptyForm());
      setProof(null);
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  const outOfWindow =
    Boolean(form.workDate) && (form.workDate > claimable.max || form.workDate < claimable.min);
  const canSubmit =
    Boolean(form.workDate && form.dayPortion && form.reason.trim()) && !outOfWindow && !saving;

  const pickProof = (file: File | null) => {
    if (file && !PROOF_MIME.has(file.type) && !/\.(pdf|jpe?g|png)$/i.test(file.name)) {
      showError("Proof must be a PDF, JPG, or PNG.");
      return;
    }
    if (file && file.size > MAX_PROOF_BYTES) {
      showError("Proof must be under 10 MB.");
      return;
    }
    setProof(file);
  };

  const submit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      const body = await api<{ success: true; data: CompOffRequest }>(
        "/api/org/leave/comp-off/requests",
        {
          method: "POST",
          body: JSON.stringify({
            workDate: form.workDate,
            dayPortion: form.dayPortion,
            reason: form.reason.trim(),
          }),
        },
      );
      let row = body.data;
      if (proof) {
        try {
          const upload = new FormData();
          upload.append("proof", proof);
          const uploaded = await api<{ success: true; data: CompOffRequest }>(
            `/api/org/leave/comp-off/requests/${row.id}/proof`,
            { method: "POST", body: upload },
          );
          row = uploaded.data;
        } catch (err) {
          showError(
            `Comp-off request sent, but the proof couldn't be attached: ${
              err instanceof Error ? err.message : "upload failed"
            }`,
          );
          onSubmitted(row);
          onClose();
          return;
        }
      }
      showSuccess("Comp-off request sent for approval.");
      onSubmitted(row);
      onClose();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not send the comp-off request.";
      setError(message);
      showError(message);
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="att-modal-overlay" role="presentation">
      <form
        className="att-modal-card comp-off-request-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="comp-off-request-title"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="att-modal-header">
          <div>
            <h3 id="comp-off-request-title">Request Comp Off</h3>
          </div>
          <button
            type="button"
            className="att-modal-close-btn"
            aria-label="Close"
            disabled={saving}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>

        <div className="att-form-grid">
          <div className="att-form-field">
            <label className="att-form-label" htmlFor="comp-off-date">
              Day you worked <span className="req">*</span>
            </label>
            <input
              id="comp-off-date"
              type="date"
              className="att-text-input"
              value={form.workDate}
              min={claimable.min}
              max={claimable.max}
              onChange={(event) => setForm((c) => ({ ...c, workDate: event.target.value }))}
              required
            />
            <span className="att-form-help">
              A weekend, holiday or extra day you worked in the last {validityDays} days.
            </span>
          </div>

          <div className="att-form-field">
            <span className="att-form-label">
              Duration <span className="req">*</span>
            </span>
            <div className="la-duration-radio-group">
              {(["half", "full"] as const).map((portion) => (
                <button
                  key={portion}
                  type="button"
                  className={`la-duration-radio-card${form.dayPortion === portion ? " is-checked" : ""}`}
                  aria-pressed={form.dayPortion === portion}
                  onClick={() => setForm((c) => ({ ...c, dayPortion: portion }))}
                >
                  <span className="la-radio-circle">
                    {form.dayPortion === portion ? <span className="la-radio-circle-dot" /> : null}
                  </span>
                  <span>{portion === "half" ? "Half day (0.5)" : "Full day (1)"}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="att-form-field">
            <div className="att-field-label-row">
              <label className="att-form-label" htmlFor="comp-off-reason">
                Remarks <span className="req">*</span>
              </label>
              <span className="att-form-counter">{form.reason.length}/500</span>
            </div>
            <textarea
              id="comp-off-reason"
              rows={3}
              maxLength={500}
              className="att-textarea"
              value={form.reason}
              onChange={(event) => setForm((c) => ({ ...c, reason: event.target.value }))}
              placeholder="Add remarks for your approver"
              required
            />
          </div>

          <div className="att-form-field">
            <span className="att-form-label">Attach proof (optional)</span>
            <FilePicker
              accept={PROOF_ACCEPT}
              file={proof}
              label="Choose file"
              hint="PDF, JPG or PNG · Max 10 MB"
              onChange={pickProof}
            />
            {proof ? (
              <button
                type="button"
                className="la-link-btn"
                disabled={saving}
                onClick={() => setProof(null)}
              >
                Remove attachment
              </button>
            ) : null}
          </div>

          <div className={`la-apply-summary${error || outOfWindow ? " has-issues" : ""}`}>
            <strong className="la-apply-summary-title">How comp off works</strong>
            <p className="la-apply-summary-balance">
              Your approver reviews this request. Once approved, it is added to your {leaveTypeName}{" "}
              balance and stays valid for {validityDays} days from the day you worked. Apply for{" "}
              {leaveTypeName} leave to use it.
            </p>
            {outOfWindow ? (
              <p className="la-apply-summary-issue">
                {form.workDate > claimable.max
                  ? "Comp off can only be requested for a day you have already worked."
                  : `This day is older than the ${validityDays}-day validity, so it can no longer be claimed.`}
              </p>
            ) : null}
            {error ? <p className="la-apply-summary-issue">{error}</p> : null}
          </div>
        </div>

        <div className="att-modal-actions">
          <button type="button" className="att-modal-cancel" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="att-modal-submit" disabled={!canSubmit}>
            {saving ? "Sending…" : "Send for approval"}
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
